import { supabaseAdmin } from '../config/supabase.js'
import { getCachedSignedUrl } from '../redis/signedUrlCache.js'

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
