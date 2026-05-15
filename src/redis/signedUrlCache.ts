import { redis } from '../config/redis.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'
import { sha256Hex } from './crypto.js'

const PREFIX = 'signedurl:'

function cacheKey(bucket: string, storagePath: string, ttlSec: number): string {
  return `${PREFIX}${sha256Hex(`${bucket}:${storagePath}:${ttlSec}`)}`
}

function cacheTtlForSignedUrl(signedUrlTtlSec: number): number {
  return Math.min(env.REDIS_SIGNED_URL_CACHE_TTL_SEC, Math.max(1, signedUrlTtlSec - 60))
}

/**
 * Caches signed URLs slightly shorter than their validity window to avoid serving expired links.
 */
export async function getCachedSignedUrl(
  bucket: string,
  storagePath: string,
  signedUrlTtlSec: number,
  createSignedUrl: () => Promise<string | null>,
): Promise<string | null> {
  const cacheTtl = cacheTtlForSignedUrl(signedUrlTtlSec)
  const key = cacheKey(bucket, storagePath, signedUrlTtlSec)
  try {
    const hit = await redis.get(key)
    if (typeof hit === 'string' && hit.length > 0) {
      return hit
    }
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis signed URL get failed (fail-open)')
  }

  const url = await createSignedUrl()
  if (!url) return null

  try {
    await redis.set(key, url, { ex: cacheTtl })
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis signed URL set failed')
  }
  return url
}

/**
 * Avoid N+1: batch mget signed-url cache keys, then sign only cache misses.
 */
export async function batchGetCachedSignedUrls(
  bucket: string,
  storagePaths: string[],
  signedUrlTtlSec: number,
  createSignedUrl: (storagePath: string) => Promise<string | null>,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  const uniquePaths = [...new Set(storagePaths.filter((p) => p.length > 0))]
  if (uniquePaths.length === 0) return out

  const cacheTtl = cacheTtlForSignedUrl(signedUrlTtlSec)
  const keys = uniquePaths.map((p) => cacheKey(bucket, p, signedUrlTtlSec))

  let cachedValues: (string | null)[] = []
  try {
    cachedValues = await redis.mget<(string | null)[]>(...keys)
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis signed URL mget failed (fail-open)')
    cachedValues = keys.map(() => null)
  }

  const misses: string[] = []
  uniquePaths.forEach((path, i) => {
    const hit = cachedValues[i]
    if (typeof hit === 'string' && hit.length > 0) {
      out.set(path, hit)
    } else {
      misses.push(path)
    }
  })

  if (misses.length === 0) return out

  await Promise.all(
    misses.map(async (path) => {
      const url = await createSignedUrl(path)
      out.set(path, url)
      if (!url) return
      try {
        await redis.set(cacheKey(bucket, path, signedUrlTtlSec), url, { ex: cacheTtl })
      } catch (e) {
        logger.warn({ err: (e as Error).message }, 'Redis signed URL set failed')
      }
    }),
  )

  return out
}
