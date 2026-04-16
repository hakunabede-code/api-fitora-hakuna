import { createHash } from 'node:crypto'
import { redis } from '../config/redis.js'

/** Prefix for API response cache keys (distinct from idempotency, OTP, etc.). */
export const CACHE_PREFIX = 'cache:api:'

/** JSON.stringify that preserves BigInt as decimal strings (Prisma document fileSize). */
export function stringifyCacheValue(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
}

export async function getCached<T>(key: string): Promise<T | null> {
  const raw = await redis.get<string>(key)
  if (raw == null) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export async function setCached(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  await redis.set(key, stringifyCacheValue(value), { ex: ttlSeconds })
}

/** SCAN + DEL — Upstash-compatible. */
export async function invalidatePattern(match: string): Promise<void> {
  let cursor: string | number = '0'
  do {
    const scanned = await redis.scan(cursor, { match, count: 100 })
    const nextCursor: string = scanned[0]
    const keys = scanned[1]
    if (keys.length > 0) {
      await redis.del(...keys)
    }
    cursor = nextCursor
  } while (String(cursor) !== '0')
}

export function stableHash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 40)
}
