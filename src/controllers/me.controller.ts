import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { AppError } from '../errors/AppError.js'
import * as documentsService from '../services/documents.service.js'

export const getMyDocuments = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const docs = await documentsService.getDocumentsByUserId(user.userId)
  const serialized = await Promise.all(
    docs.map((d: Parameters<typeof documentsService.serializeDocument>[0]) =>
      documentsService.serializeDocument(d),
    ),
  )
  return response(c, 200, 'Documents retrieved successfully', serialized)
}

export const uploadMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const file = c.get('uploadedFile')
  if (!file) throw new AppError('No file uploaded', 400, 'NO_FILE_400')

  const user = c.get('user')
  const { category } = c.get('validatedBody') as { category: string }

  const doc = await documentsService.createDocument(file, {
    userId: user.userId,
    category,
  })

  return response(c, 201, 'Document uploaded successfully', await documentsService.serializeDocument(doc))
}

export const patchMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const { documentId } = c.get('validatedParams') as { documentId: string }
  const { originalName } = c.get('validatedBody') as { originalName: string }
  const user = c.get('user')

  const doc = await documentsService.updateDocumentOriginalName(documentId, originalName, user.userId)
  return response(c, 200, 'Document updated successfully', await documentsService.serializeDocument(doc))
}

export const deleteMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const { documentId } = c.get('validatedParams') as { documentId: string }
  const user = c.get('user')

  const doc = await documentsService.getDocumentById(documentId)
  if (doc.userId !== user.userId) {
    throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND_404')
  }

  await documentsService.removeStoredFile(doc)
  await documentsService.softDeleteDocument(documentId)
  return c.body(null, 204)
}
