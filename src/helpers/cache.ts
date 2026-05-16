import { createHash } from 'node:crypto'
import { redis } from '../config/redis.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'

/** Prefix for API response cache keys (distinct from idempotency, OTP, etc.). Bump `CACHE_API_VERSION` to bust stale entries without SCAN. */
export const CACHE_PREFIX = `cache:api:v${env.CACHE_API_VERSION}:`

export type CacheStatus = 'HIT' | 'MISS' | 'BYPASS'

export type CachedResult<T> = {
  data: T
  cache: CacheStatus
}

/** JSON.stringify that preserves BigInt as decimal strings (Prisma document fileSize). */
export function stringifyCacheValue(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
}

export function stableHash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 40)
}

/**
 * Upstash `@upstash/redis` may return already-parsed JSON objects on GET, not strings.
 * Support both shapes so cache hits work after SET with `stringifyCacheValue`.
 */
export function deserializeRedisJsonValue<T>(raw: unknown): T | null {
  if (raw == null) return null
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return null
    return JSON.parse(trimmed) as T
  }
  if (typeof raw === 'object') {
    return raw as T
  }
  return null
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis.get(key)
    if (raw == null) return null
    return deserializeRedisJsonValue<T>(raw)
  } catch (e) {
    logger.warn({ err: (e as Error).message, key }, 'Redis cache get failed (fail-open)')
    return null
  }
}

export async function cacheSet(
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<void> {
  try {
    await redis.set(key, stringifyCacheValue(value), { ex: ttlSeconds })
  } catch (e) {
    logger.warn({ err: (e as Error).message, key }, 'Redis cache set failed (fail-open)')
  }
}

export async function cacheDel(key: string): Promise<void> {
  try {
    await redis.del(key)
  } catch (e) {
    logger.warn({ err: (e as Error).message, key }, 'Redis cache del failed (fail-open)')
  }
}

/** Batch delete via Upstash pipeline. */
export async function cacheDelMany(keys: string[]): Promise<void> {
  if (keys.length === 0) return
  try {
    const pipeline = redis.pipeline()
    for (const key of keys) {
      pipeline.del(key)
    }
    await pipeline.exec()
  } catch (e) {
    logger.warn({ err: (e as Error).message, count: keys.length }, 'Redis cache delMany failed (fail-open)')
  }
}

/** SCAN + DEL — Upstash-compatible. */
export async function cacheDelPattern(match: string): Promise<void> {
  try {
    let cursor: string | number = '0'
    do {
      const scanned = await redis.scan(cursor, { match, count: 100 })
      const nextCursor: string = scanned[0]
      const keys = scanned[1]
      if (keys.length > 0) {
        await cacheDelMany(keys)
      }
      cursor = nextCursor
    } while (String(cursor) !== '0')
  } catch (e) {
    logger.warn({ err: (e as Error).message, match }, 'Redis cache pattern del failed (fail-open)')
  }
}

/** @deprecated Use cacheGet — kept for existing imports. */
export const getCached = cacheGet

/** @deprecated Use cacheSet */
export const setCached = cacheSet

/** @deprecated Use cacheDelPattern */
export const invalidatePattern = cacheDelPattern

export async function readThroughCache<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
): Promise<CachedResult<T>> {
  const hit = await cacheGet<T>(key)
  if (hit != null) {
    return { data: hit, cache: 'HIT' }
  }

  const data = await loader()
  await cacheSet(key, data, ttlSeconds)
  return { data, cache: 'MISS' }
}
