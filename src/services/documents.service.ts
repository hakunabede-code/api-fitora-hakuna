import type { Document, FileCategory } from '@prisma/client'
import { documentRepository } from '../repositories/document.repository.js'
import { invalidateProfileMeCache } from './auth/profile.service.js'
import {
  invalidateFeedCachesForUsers,
  invalidateChallengeCaches,
  invalidateFollowDiscoveryCaches,
  invalidateLeaderboardCaches,
} from './cacheInvalidation.service.js'
import { supabaseAdmin } from '../config/supabase.js'
import { AppError } from '../errors/AppError.js'
import { uploadToStorage, deleteFromStorage } from '../services/storage/storage.service.js'
import logger from '../config/logger.js'
import { getCachedSignedUrl } from '../redis/signedUrlCache.js'
import type { UploadedFile } from '../types/context.js'
import { assertCanAccessDocumentOwner } from '../helpers/resourceAccess.js'
import type { UserType } from '@prisma/client'

const SIGNED_URL_TTL_SEC = 3600

export async function invalidateCachesAfterDocumentChange(
  userId: string,
  category: FileCategory,
): Promise<void> {
  if (category === 'PROFILE_PICTURE') {
    await Promise.allSettled([
      invalidateProfileMeCache(userId),
      invalidateLeaderboardCaches(),
      invalidateChallengeCaches(),
      invalidateFeedCachesForUsers([userId]),
      invalidateFollowDiscoveryCaches(userId),
    ])
  }
}

/** BigInt fileSize → number for JSON */
function plainFileSize(doc: { fileSize?: bigint; [k: string]: unknown }) {
  return doc.fileSize != null ? Number(doc.fileSize) : doc.fileSize
}

/** Resolves `fileUrl`: profile public URL, or signed URL for private `documents` bucket. */
export async function serializeDocument(doc: Document): Promise<Record<string, unknown>> {
  const base: Record<string, unknown> = { ...doc, fileSize: plainFileSize(doc) }

  if (doc.category === 'PROFILE_PICTURE') {
    return { ...base, fileUrl: doc.fileUrl }
  }

  const signedUrl = await getCachedSignedUrl('documents', doc.filePath, SIGNED_URL_TTL_SEC, async () => {
    const { data, error } = await supabaseAdmin.storage
      .from('documents')
      .createSignedUrl(doc.filePath, SIGNED_URL_TTL_SEC)
    if (error || !data?.signedUrl) {
      logger.warn({ err: error?.message, path: doc.filePath }, 'createSignedUrl failed')
      return null
    }
    return data.signedUrl
  })

  if (signedUrl) {
    return { ...base, fileUrl: signedUrl }
  }

  return { ...base, fileUrl: '' }
}

export async function serializeWithDocuments<T extends { documents?: unknown[] }>(item: T): Promise<T> {
  if (!item.documents?.length) {
    return item
  }
  const docs = await Promise.all(
    item.documents.map((d) => serializeDocument(d as Document)),
  )
  return { ...item, documents: docs }
}

export const createDocument = async (
  file: UploadedFile,
  opts: {
    userId: string
    category: FileCategory | string
  },
) => {
  const buffer = file.buffer
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new AppError('Invalid upload', 400, 'NO_FILE_400')
  }

  const category = opts.category as FileCategory

  if (category === 'PROFILE_PICTURE') {
    const existing = await documentRepository.findMany({
      where: {
        userId: opts.userId,
        category: 'PROFILE_PICTURE',
        deletedAt: null,
      },
    })
    await Promise.all(
      existing.map(async (d) => {
        await removeStoredFile(d)
        await softDeleteDocument(d.documentId, { skipInvalidate: true })
      }),
    )
  }

  const { path: storagePath, publicUrl, mimeType, size } = await uploadToStorage(buffer, category)
  const fileName = storagePath.split('/').pop() ?? storagePath
  const fileUrl = publicUrl ?? ''

  const doc = await documentRepository.create({
    data: {
      userId: opts.userId,
      fileName,
      originalName: file.originalname,
      mimeType,
      fileSize: BigInt(size),
      filePath: storagePath,
      fileUrl,
      category,
    },
  })
  await invalidateCachesAfterDocumentChange(opts.userId, category)
  return doc
}

const MY_DOCUMENTS_LIST_MAX = 200

export const getDocumentsByUserId = async (userId: string) => {
  return documentRepository.findMany({
    where: { userId, deletedAt: null },
    orderBy: { createdAt: 'desc' },
    take: MY_DOCUMENTS_LIST_MAX,
  })
}

export const getDocumentById = async (documentId: string) => {
  const doc = await documentRepository.findUnique({ where: { documentId } })
  if (!doc || doc.deletedAt) {
    throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND_404')
  }
  return doc
}

export const updateDocumentOriginalName = async (
  documentId: string,
  originalName: string,
  actorUserId: string,
  actorType: UserType,
) => {
  const doc = await getDocumentById(documentId)
  await assertCanAccessDocumentOwner(actorType, actorUserId, doc.userId)
  const updated = await documentRepository.update({
    where: { documentId },
    data: { originalName },
  })
  // Invalidate the OWNER's caches, which is not necessarily the actor when an
  // admin renames someone else's document.
  await invalidateCachesAfterDocumentChange(doc.userId, doc.category)
  return updated
}

export const softDeleteDocument = async (
  documentId: string,
  options?: { skipInvalidate?: boolean },
) => {
  const row = await documentRepository.update({
    where: { documentId },
    data: { deletedAt: new Date() },
  })
  if (!options?.skipInvalidate) {
    await invalidateCachesAfterDocumentChange(row.userId, row.category)
  }
  return row
}

/** Remove file from Supabase storage (object keys may look like `uploads/...` inside the documents bucket). */
export async function removeStoredFile(doc: Pick<Document, 'filePath' | 'category'>): Promise<void> {
  if (doc.filePath.startsWith('https://') || doc.filePath.startsWith('http://')) return
  await deleteFromStorage(doc.filePath, doc.category)
}
