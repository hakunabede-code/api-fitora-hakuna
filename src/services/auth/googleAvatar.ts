import sharp from 'sharp'
import { documentRepository } from '../../repositories/document.repository.js'
import { uploadToStorage, deleteFromStorage } from '../storage/storage.service.js'
import { invalidateCachesAfterDocumentChange } from '../documents.service.js'
import logger from '../../config/logger.js'

/**
 * Google sign-in photos arrive as a link to Google (`…googleusercontent.com/…=s96-c`)
 * and used to be stored as that link. A copy in our own storage is a small WebP on
 * our CDN like every other avatar: no dependency on Google keeping the link alive,
 * sharp on a 3x screen, and no surprise sizes (one was a 571 KB animated GIF).
 */

/** Long edge we keep: an avatar is drawn at 100 CSS px at most, 3x on a phone. */
export const GOOGLE_AVATAR_EDGE = 256
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024

export function isGoogleAvatarUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && hostname.endsWith('.googleusercontent.com')
  } catch {
    return false
  }
}

/** Google draws the photo at the size its URL asks for (`=s96-c`): ask for ours. */
export function googleAvatarAtSize(url: string, size = GOOGLE_AVATAR_EDGE): string {
  if (!isGoogleAvatarUrl(url)) return url
  const u = new URL(url)
  u.pathname = /=[^/]*$/.test(u.pathname)
    ? u.pathname.replace(/=[^/]*$/, `=s${size}-c`)
    : `${u.pathname}=s${size}-c`
  return u.toString()
}

/** First frame, upright, square-cropped by Google already, as WebP. */
export async function toAvatarWebp(input: Buffer): Promise<Buffer> {
  return sharp(input, { pages: 1 })
    .rotate()
    .resize({ width: GOOGLE_AVATAR_EDGE, height: GOOGLE_AVATAR_EDGE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer()
}

async function download(url: string): Promise<Buffer | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) {
    await res.body?.cancel()
    return null
  }
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > MAX_DOWNLOAD_BYTES) {
    await res.body?.cancel()
    return null
  }
  const buffer = Buffer.from(await res.arrayBuffer())
  return buffer.length > MAX_DOWNLOAD_BYTES ? null : buffer
}

type GoogleAvatarDoc = { documentId: string; userId: string; filePath: string }

/**
 * Replace a Google-link avatar row with a copy in our storage, in place, so it stays
 * the user's current avatar. Leaves the row alone if the user changed their photo in
 * the meantime. Never throws; returns whether the row now points at our copy.
 */
export async function copyGoogleAvatarToStorage(doc: GoogleAvatarDoc): Promise<boolean> {
  if (!isGoogleAvatarUrl(doc.filePath)) return false
  let storedPath: string | null = null
  try {
    const original =
      (await download(googleAvatarAtSize(doc.filePath))) ?? (await download(doc.filePath))
    if (!original) return false
    const webp = await toAvatarWebp(original)
    const { path, publicUrl, mimeType, size } = await uploadToStorage(webp, 'PROFILE_PICTURE')
    storedPath = path
    const { count } = await documentRepository.updateMany({
      where: { documentId: doc.documentId, filePath: doc.filePath, deletedAt: null },
      data: {
        fileName: path.split('/').pop() ?? path,
        originalName: 'google-avatar.webp',
        mimeType,
        fileSize: BigInt(size),
        filePath: path,
        fileUrl: publicUrl ?? '',
      },
    })
    if (count === 0) {
      // Replaced or removed while we worked: drop the copy nobody points at.
      await deleteFromStorage(path, 'PROFILE_PICTURE').catch(() => undefined)
      return false
    }
    await invalidateCachesAfterDocumentChange(doc.userId, 'PROFILE_PICTURE')
    return true
  } catch (err) {
    logger.warn(
      { userId: doc.userId, err: err instanceof Error ? err.message : String(err) },
      'Could not copy Google avatar; keeping the Google link',
    )
    if (storedPath) await deleteFromStorage(storedPath, 'PROFILE_PICTURE').catch(() => undefined)
    return false
  }
}
