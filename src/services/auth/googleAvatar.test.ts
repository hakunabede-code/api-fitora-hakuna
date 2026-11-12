import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'

/** Google sign-in photos: copied into our storage as a small WebP, never at the cost of sign-in. */

const m = vi.hoisted(() => ({
  updateMany: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(async () => {}),
  invalidate: vi.fn(async () => {}),
  warn: vi.fn(),
}))

vi.mock('../../repositories/document.repository.js', () => ({
  documentRepository: { updateMany: m.updateMany },
}))
vi.mock('../storage/storage.service.js', () => ({ uploadToStorage: m.upload, deleteFromStorage: m.remove }))
vi.mock('../documents.service.js', () => ({ invalidateCachesAfterDocumentChange: m.invalidate }))
vi.mock('../../config/logger.js', () => ({ default: { warn: m.warn } }))

const { copyGoogleAvatarToStorage, googleAvatarAtSize, isGoogleAvatarUrl, toAvatarWebp } = await import(
  './googleAvatar.js'
)

const GOOGLE = 'https://lh3.googleusercontent.com/a/ACg8ocJNcZaxrurwZoyKY7l13u3T=s96-c'
const doc = { documentId: 'doc-1', userId: 'user-1', filePath: GOOGLE }
let png: Buffer

beforeEach(async () => {
  vi.clearAllMocks()
  png = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#3b82f6' } }).png().toBuffer()
  m.upload.mockResolvedValue({ path: 'avatars/new.webp', publicUrl: 'https://cdn/avatars/new.webp', mimeType: 'image/webp', size: 900 })
  m.updateMany.mockResolvedValue({ count: 1 })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(png, { status: 200 })))
})
afterEach(() => vi.unstubAllGlobals())

describe('googleAvatarAtSize', () => {
  it('asks Google for a 256px photo instead of 96px', () => {
    expect(googleAvatarAtSize(GOOGLE)).toBe('https://lh3.googleusercontent.com/a/ACg8ocJNcZaxrurwZoyKY7l13u3T=s256-c')
  })

  it('adds the size when the link has none', () => {
    expect(googleAvatarAtSize('https://lh3.googleusercontent.com/a/abc')).toBe('https://lh3.googleusercontent.com/a/abc=s256-c')
  })

  it('leaves links to anywhere else alone', () => {
    expect(googleAvatarAtSize('https://example.com/a.jpg=s96-c')).toBe('https://example.com/a.jpg=s96-c')
    expect(isGoogleAvatarUrl('avatars/x.webp')).toBe(false)
    expect(isGoogleAvatarUrl('http://lh3.googleusercontent.com/a/x')).toBe(false)
  })
})

describe('toAvatarWebp', () => {
  it('makes a WebP no bigger than 256px', async () => {
    const out = await toAvatarWebp(png)
    const meta = await sharp(out).metadata()
    expect(meta.format).toBe('webp')
    expect(Math.max(meta.width!, meta.height!)).toBe(256)
  })

  it('keeps only the first frame of an animated photo', async () => {
    const frame = (colour: string) =>
      sharp({ create: { width: 64, height: 64, channels: 4, background: colour } }).png().toBuffer()
    const frames = [await frame('#f00'), await frame('#0f0'), await frame('#00f')]
    const gif = await sharp(frames, { join: { animated: true } }).gif().toBuffer()
    expect((await sharp(gif).metadata()).pages).toBe(3)
    expect((await sharp(await toAvatarWebp(gif)).metadata()).pages ?? 1).toBe(1)
  })
})

describe('copyGoogleAvatarToStorage', () => {
  it('stores a WebP copy and points the same avatar row at it', async () => {
    await expect(copyGoogleAvatarToStorage(doc)).resolves.toBe(true)
    expect(vi.mocked(fetch).mock.calls[0]![0]).toContain('=s256-c')
    const [uploaded, category] = m.upload.mock.calls[0]!
    expect(category).toBe('PROFILE_PICTURE')
    expect((await sharp(uploaded as Buffer).metadata()).format).toBe('webp')
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { documentId: 'doc-1', filePath: GOOGLE, deletedAt: null },
      data: expect.objectContaining({ filePath: 'avatars/new.webp', fileUrl: 'https://cdn/avatars/new.webp', mimeType: 'image/webp' }),
    })
    expect(m.invalidate).toHaveBeenCalledWith('user-1', 'PROFILE_PICTURE')
  })

  it('drops the copy when the user changed their photo meanwhile', async () => {
    m.updateMany.mockResolvedValue({ count: 0 })
    await expect(copyGoogleAvatarToStorage(doc)).resolves.toBe(false)
    expect(m.remove).toHaveBeenCalledWith('avatars/new.webp', 'PROFILE_PICTURE')
    expect(m.invalidate).not.toHaveBeenCalled()
  })

  it('keeps the Google link when Google does not answer', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('nope', { status: 404 }))
    await expect(copyGoogleAvatarToStorage(doc)).resolves.toBe(false)
    expect(m.upload).not.toHaveBeenCalled()
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it('never throws: a failed save is logged and its upload removed', async () => {
    m.updateMany.mockRejectedValue(new Error('connection lost'))
    await expect(copyGoogleAvatarToStorage(doc)).resolves.toBe(false)
    expect(m.remove).toHaveBeenCalledWith('avatars/new.webp', 'PROFILE_PICTURE')
    expect(m.warn).toHaveBeenCalled()
  })

  it('does nothing for an avatar already in our storage', async () => {
    await expect(copyGoogleAvatarToStorage({ ...doc, filePath: 'avatars/mine.webp' })).resolves.toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
})
