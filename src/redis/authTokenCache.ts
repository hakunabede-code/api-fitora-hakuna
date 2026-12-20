import type { User } from '@supabase/supabase-js'
import { stableHash, cacheGet, cacheSet } from '../helpers/cache.js'
import { env } from '../config/env.js'
import { supabase } from '../config/supabase.js'

export type CachedAuthIdentity = {
  id: string
  email: string | undefined
  email_confirmed_at: string | null | undefined
  user_metadata: Record<string, unknown> | undefined
}

const LOCAL_TTL_MS = 60_000
const localByToken = new Map<string, { user: CachedAuthIdentity; expiresAt: number }>()
const inflight = new Map<string, Promise<CachedAuthIdentity | null>>()

function cacheKey(token: string): string {
  return `auth:token:${stableHash(token)}`
}

function readLocal(token: string): CachedAuthIdentity | null {
  const row = localByToken.get(token)
  if (!row) return null
  if (Date.now() > row.expiresAt) {
    localByToken.delete(token)
    return null
  }
  return row.user
}

function writeLocal(token: string, user: CachedAuthIdentity): void {
  localByToken.set(token, { user, expiresAt: Date.now() + LOCAL_TTL_MS })
}

/**
 * Remember whose token this is, straight from the Supabase answer that gave it out. An app
 * that has just refreshed its session sends several requests at once, and each would
 * otherwise arrive before anyone had looked the new token up.
 */
export function rememberAccessToken(token: string, user: User): CachedAuthIdentity {
  const identity: CachedAuthIdentity = {
    id: user.id,
    email: user.email,
    email_confirmed_at: user.email_confirmed_at,
    user_metadata: user.user_metadata as Record<string, unknown> | undefined,
  }
  writeLocal(token, identity)
  void cacheSet(cacheKey(token), identity, env.AUTH_TOKEN_CACHE_TTL_SEC)
  return identity
}

/**
 * The user of a token Supabase has already vouched for, from the caches alone.
 * A token nobody has checked yet gives null and costs no Supabase call, so this
 * is safe to ask before a request has been rate limited.
 */
export async function cachedAuthUserForToken(token: string): Promise<CachedAuthIdentity | null> {
  const local = readLocal(token)
  if (local) return local

  const redisHit = await cacheGet<CachedAuthIdentity>(cacheKey(token))
  if (redisHit) writeLocal(token, redisHit)
  return redisHit
}

/**
 * Resolve Supabase user for a bearer token with in-process dedupe + short TTL caches.
 * Parallel requests with the same token share one `getUser` round trip.
 */
export async function resolveAuthUserForToken(
  token: string,
): Promise<CachedAuthIdentity | null> {
  const known = await cachedAuthUserForToken(token)
  if (known) return known

  const existing = inflight.get(token)
  if (existing) return existing

  const promise = (async (): Promise<CachedAuthIdentity | null> => {
    const { data: { user }, error } = await supabase.auth.getUser(token)
    if (error || !user) return null
    return rememberAccessToken(token, user)
  })()

  inflight.set(token, promise)
  try {
    return await promise
  } finally {
    inflight.delete(token)
  }
}
