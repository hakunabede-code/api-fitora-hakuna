import sharp from 'sharp'
import type { FileCategory } from '@prisma/client'

/**
 * Longest edge, in pixels, a photo is stored at. Phones send 3–5 MB originals;
 * the feed shows them at most ~1200 device pixels wide and an avatar at 40–100,
 * so storing them at full size made every screen download megabytes it never showed.
 * Categories left out (documents, receipts) are stored exactly as uploaded.
 */
export const STORED_IMAGE_EDGE: Partial<Record<FileCategory, number>> = {
  PROFILE_PICTURE: 512,
  ACTIVITY_MEDIA: 1440,
}

const WEBP_QUALITY = 78

export type CompressedImage = { buffer: Buffer; mime: 'image/webp'; ext: 'webp' }

/**
 * Re-encodes a photo for the web: turned upright from its EXIF orientation,
 * metadata (including GPS) dropped, no larger than `maxEdge`, saved as WebP.
 *
 * Returns null when the upload should be kept as it is: unreadable, animated, or
 * already smaller than the result. Compression must never fail an upload.
 */
export async function compressImage(input: Buffer, maxEdge: number): Promise<CompressedImage | null> {
  try {
    const image = sharp(input)
    const meta = await image.metadata()
    if ((meta.pages ?? 1) > 1) return null
    const output = await image
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer()
    if (output.length >= input.length) return null
    return { buffer: output, mime: 'image/webp', ext: 'webp' }
  } catch {
    return null
  }
}
