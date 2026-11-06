import { supabaseAdmin } from '../config/supabase.js'
import { batchGetCachedSignedUrls, getCachedSignedUrl } from '../redis/signedUrlCache.js'

const POST_IMAGE_SIGNED_URL_TTL_SEC = 3600
const DOCUMENTS_URI_PREFIX = 'documents://'

function extractDocumentsPathFromUrl(url: string): string | null {
  const trimmed = url.trim()
  if (!trimmed) return null
  if (trimmed.startsWith(DOCUMENTS_URI_PREFIX)) {
    return trimmed.slice(DOCUMENTS_URI_PREFIX.length) || null
  }
  try {
    const parsed = new URL(trimmed)
    const signMarker = '/storage/v1/object/sign/documents/'
    const publicMarker = '/storage/v1/object/public/documents/'
    const pathFromSign = parsed.pathname.includes(signMarker)
      ? parsed.pathname.split(signMarker)[1]
      : null
    const pathFromPublic = parsed.pathname.includes(publicMarker)
      ? parsed.pathname.split(publicMarker)[1]
      : null
    const rawPath = pathFromSign ?? pathFromPublic
    if (!rawPath) return null
    const decoded = decodeURIComponent(rawPath)
    return decoded || null
  } catch {
    return null
  }
}

export function normalizeIncomingPostImageUrl(imageUrl?: string | null): string | undefined {
  const raw = imageUrl?.trim()
  if (!raw) return undefined
  const path = extractDocumentsPathFromUrl(raw)
  if (!path) return raw
  return `${DOCUMENTS_URI_PREFIX}${path}`
}

/** A post's two photo slots, filled in order: removing the first moves the second up. */
export function normalizePostImages(
  first?: string | null,
  second?: string | null,
): { imageUrl: string | null; imageUrl2: string | null } {
  const [imageUrl = null, imageUrl2 = null] = [first, second]
    .map((url) => normalizeIncomingPostImageUrl(url))
    .filter((url): url is string => !!url)
  return { imageUrl, imageUrl2 }
}

export async function resolvePostImageUrl(imageUrl?: string | null): Promise<string | null> {
  const raw = imageUrl?.trim()
  if (!raw) return null
  const path = extractDocumentsPathFromUrl(raw)
  if (!path) return raw
  const signedUrl = await getCachedSignedUrl(
    'documents',
    path,
    POST_IMAGE_SIGNED_URL_TTL_SEC,
    async () => {
      const { data, error } = await supabaseAdmin.storage
        .from('documents')
        .createSignedUrl(path, POST_IMAGE_SIGNED_URL_TTL_SEC)
      if (error || !data?.signedUrl) return null
      return data.signedUrl
    },
  )
  return signedUrl ?? ''
}

/** Avoid N+1: batch-resolve post image URLs (Redis mget + parallel Supabase sign for misses). */
export async function batchResolvePostImageUrls(
  imageUrls: (string | null | undefined)[],
): Promise<(string | null)[]> {
  const results: (string | null)[] = new Array(imageUrls.length).fill(null)
  const pathsToSign: string[] = []
  const indexByPath = new Map<string, number[]>()

  for (let i = 0; i < imageUrls.length; i++) {
    const raw = imageUrls[i]?.trim() ?? ''
    if (!raw) {
      results[i] = null
      continue
    }
    const path = extractDocumentsPathFromUrl(raw)
    if (!path) {
      results[i] = raw
      continue
    }
    pathsToSign.push(path)
    const indices = indexByPath.get(path) ?? []
    indices.push(i)
    indexByPath.set(path, indices)
  }

  if (pathsToSign.length === 0) return results

  const signedByPath = await batchGetCachedSignedUrls(
    'documents',
    pathsToSign,
    POST_IMAGE_SIGNED_URL_TTL_SEC,
    async (path) => {
      const { data, error } = await supabaseAdmin.storage
        .from('documents')
        .createSignedUrl(path, POST_IMAGE_SIGNED_URL_TTL_SEC)
      if (error || !data?.signedUrl) return null
      return data.signedUrl
    },
  )

  for (const [path, indices] of indexByPath) {
    const signed = signedByPath.get(path) ?? ''
    for (const idx of indices) {
      results[idx] = signed
    }
  }

  return results
}

/** Signed URLs for both photo slots of each post, in one batch. */
export async function batchResolvePostImages(
  rows: { imageUrl?: string | null; imageUrl2?: string | null }[],
): Promise<{ imageUrl: string | null; imageUrl2: string | null }[]> {
  const resolved = await batchResolvePostImageUrls(rows.flatMap((row) => [row.imageUrl, row.imageUrl2]))
  return rows.map((_, idx) => ({
    imageUrl: resolved[idx * 2] ?? null,
    imageUrl2: resolved[idx * 2 + 1] ?? null,
  }))
}
