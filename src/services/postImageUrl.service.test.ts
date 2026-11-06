import { beforeEach, describe, expect, it, vi } from 'vitest'

const batchGetCachedSignedUrls = vi.fn()

vi.mock('../config/supabase.js', () => ({ supabaseAdmin: {} }))
vi.mock('../redis/signedUrlCache.js', () => ({
  batchGetCachedSignedUrls: (...a: unknown[]) => batchGetCachedSignedUrls(...a),
  getCachedSignedUrl: vi.fn(),
}))

const { batchResolvePostImages, normalizePostImages } = await import('./postImageUrl.service.js')

describe('normalizePostImages', () => {
  it('keeps two photos in order', () => {
    expect(normalizePostImages('https://a.test/1.jpg', 'https://a.test/2.jpg')).toEqual({
      imageUrl: 'https://a.test/1.jpg',
      imageUrl2: 'https://a.test/2.jpg',
    })
  })

  it('moves the second photo up when the first is gone, so a post never has a gap', () => {
    expect(normalizePostImages(null, 'https://a.test/2.jpg')).toEqual({
      imageUrl: 'https://a.test/2.jpg',
      imageUrl2: null,
    })
    expect(normalizePostImages('  ', 'https://a.test/2.jpg').imageUrl).toBe('https://a.test/2.jpg')
  })

  it('clears both slots when there are no photos', () => {
    expect(normalizePostImages(null, null)).toEqual({ imageUrl: null, imageUrl2: null })
    expect(normalizePostImages()).toEqual({ imageUrl: null, imageUrl2: null })
  })

  it('stores uploaded files as a documents reference, not a URL that expires', () => {
    const signed = 'https://x.supabase.co/storage/v1/object/sign/documents/posts/a.jpg?token=abc'
    expect(normalizePostImages(signed, 'documents://posts/b.jpg')).toEqual({
      imageUrl: 'documents://posts/a.jpg',
      imageUrl2: 'documents://posts/b.jpg',
    })
  })
})

describe('batchResolvePostImages', () => {
  beforeEach(() => {
    batchGetCachedSignedUrls.mockReset()
    batchGetCachedSignedUrls.mockImplementation(async (_bucket: string, paths: string[]) => {
      return new Map(paths.map((path) => [path, `https://signed.test/${path}`]))
    })
  })

  it('gives each post its own two photos', async () => {
    const images = await batchResolvePostImages([
      { imageUrl: 'documents://a.jpg', imageUrl2: 'documents://b.jpg' },
      { imageUrl: 'documents://c.jpg', imageUrl2: null },
      { imageUrl: null, imageUrl2: null },
    ])
    expect(images).toEqual([
      { imageUrl: 'https://signed.test/a.jpg', imageUrl2: 'https://signed.test/b.jpg' },
      { imageUrl: 'https://signed.test/c.jpg', imageUrl2: null },
      { imageUrl: null, imageUrl2: null },
    ])
  })

  it('never hands out a raw storage reference for the second photo', async () => {
    const [images] = await batchResolvePostImages([{ imageUrl: 'documents://a.jpg', imageUrl2: 'documents://b.jpg' }])
    expect(JSON.stringify(images)).not.toContain('documents://')
  })
})
