import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { compressImage } from './image-compress.js'

/** A noisy photo-like JPEG, so it does not compress to nothing. */
async function photo(width: number, height: number, quality = 95) {
  const pixels = Buffer.alloc(width * height * 3)
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = (i * 7919) % 251
  return sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality }).toBuffer()
}

describe('compressImage', () => {
  it('shrinks a large photo to the edge limit as WebP', async () => {
    const input = await photo(3000, 2000)
    const out = await compressImage(input, 1440)
    expect(out).not.toBeNull()
    const meta = await sharp(out!.buffer).metadata()
    expect(meta.format).toBe('webp')
    expect(Math.max(meta.width!, meta.height!)).toBe(1440)
    expect(out!.buffer.length).toBeLessThan(input.length)
  })

  it('never enlarges a small image', async () => {
    const input = await photo(300, 200)
    const out = await compressImage(input, 512)
    if (out) {
      const meta = await sharp(out.buffer).metadata()
      expect(meta.width).toBe(300)
    }
  })

  it('applies the EXIF orientation, so a portrait photo stays portrait', async () => {
    const sideways = await sharp(await photo(1200, 800)).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const out = await compressImage(sideways, 600)
    const meta = await sharp(out!.buffer).metadata()
    expect(meta.height).toBeGreaterThan(meta.width!)
    expect(meta.orientation).toBeUndefined()
  })

  it('keeps the original when it is not an image', async () => {
    expect(await compressImage(Buffer.from('%PDF-1.4 not a photo'), 512)).toBeNull()
  })
})
