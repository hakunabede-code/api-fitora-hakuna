import { createHash } from 'node:crypto'
import { createMiddleware } from 'hono/factory'
import type { Context } from 'hono'
import type { Ratelimit } from '@upstash/ratelimit'
import {
  authIpLimiter,
  authLimiter,
  loginHintLimiter,
  apiLimiter,
  sessionLimiter,
  torabotLimiter,
} from '../config/ratelimit.js'
import { cachedAuthUserForToken } from '../redis/authTokenCache.js'
import type { AppEnv } from '../types/context.js'
import logger from '../config/logger.js'

type KeyResolver = (c: Context<AppEnv>) => string | Promise<string>

/**
 * The caller's IP. Render sits behind Cloudflare, which sets `CF-Connecting-IP`
 * itself (a client cannot override it); the leftmost `X-Forwarded-For` entry is
 * client-supplied and only a fallback for other hosts and local dev.
 */
export function clientIp(c: Context<AppEnv>): string {
  return (
    c.req.header('cf-connecting-ip')?.trim() ||
    c.req.header('true-client-ip')?.trim() ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

const ipIdentifier: KeyResolver = (c) => clientIp(c)

/**
 * IP + the email in the JSON body (hashed — no addresses in Redis keys). Falls
 * back to IP alone for bodies without one (e.g. reset by token).
 */
const ipEmailIdentifier: KeyResolver = async (c) => {
  let email = ''
  try {
    const body = (await c.req.json()) as { email?: unknown }
    if (typeof body?.email === 'string') email = body.email.trim().toLowerCase()
  } catch {
    // Not JSON — the validator will reject it after us.
  }
  const ip = clientIp(c)
  return email ? `${ip}:${createHash('sha256').update(email).digest('hex').slice(0, 24)}` : ip
}

/**
 * User-keyed identifier for authenticated routes. Falls back to IP so that a
 * misordered middleware chain (rate-limit before authenticate) still returns a
 * usable bucket instead of hammering the shared `unknown` key.
 */
const userIdentifier: KeyResolver = (c) => {
  const user = c.get('user')
  return user?.userId ?? `ip:${ipIdentifier(c)}`
}

/**
 * Ordinary traffic: signed-in people are counted one by one, everyone else by IP.
 * A campus or office shares one IP, so counting only by IP let a handful of people
 * use up the whole building's budget. The limiter runs before `authenticate`, so
 * only a token already known to be good gets its own count: the first request with a
 * new token, and any made-up one, still counts against the IP.
 */
const signedInUserOrIp: KeyResolver = async (c) => {
  const header = c.req.header('authorization')
  const user = header?.startsWith('Bearer ') ? await cachedAuthUserForToken(header.slice(7)) : null
  return user ? `user:${user.id}` : clientIp(c)
}

interface RateLimitOptions {
  message?: string
  keyResolver?: KeyResolver
  /**
   * What to do when Redis itself is unreachable.
   *
   * `false` (default) — allow the request. Correct for ordinary traffic: an
   * Upstash blip should not take the whole API down.
   *
   * `true` — reject with 503. Reserved for credential-guessing routes (login,
   * register, password reset, email verification), where failing open turns a
   * cache outage into an unlimited brute-force window. Deliberately NOT applied
   * to `/auth/refresh` or `/auth/oauth-session`: rejecting those would log every
   * active user out during a Redis blip.
   */
  failClosed?: boolean
}

const createRateLimitMiddleware = (
  limiter: Ratelimit,
  {
    message = 'Too many requests, please try again later',
    keyResolver = ipIdentifier,
    failClosed = false,
  }: RateLimitOptions = {},
) =>
  createMiddleware<AppEnv>(async (c, next): Promise<Response | void> => {
    const key = await keyResolver(c)
    try {
      const { success, limit, remaining, reset, pending } = await limiter.limit(key)
      void pending

      c.header('RateLimit-Limit', String(limit))
      c.header('RateLimit-Remaining', String(remaining))
      c.header('RateLimit-Reset', new Date(reset).toISOString())

      if (!success) {
        return c.json({
          statusCode: 429,
          success: false as const,
          message,
          errorCode: 'RATE_LIMIT_429',
          timestamp: new Date().toISOString(),
          errors: [] as unknown[],
        }, 429)
      }
      await next()
    } catch (err) {
      if (failClosed) {
        logger.error(
          { err, identifier: key, path: c.req.path },
          'Rate limiter unavailable — REJECTING request (fail-closed route)',
        )
        return c.json({
          statusCode: 503,
          success: false as const,
          message: 'Service temporarily unavailable, please try again shortly',
          errorCode: 'RATE_LIMIT_UNAVAILABLE_503',
          timestamp: new Date().toISOString(),
          errors: [] as unknown[],
        }, 503)
      }
      logger.error({ err, identifier: key }, 'Rate limiter unavailable — allowing request')
      await next()
    }
  })

/**
 * Session continuity (`/auth/refresh`, `/auth/oauth-session`): its own generous
 * per-IP bucket (`rl:session`), fail-open so a Redis outage never signs anyone
 * out. Deliberately separate from the credential budget below.
 */
export const authRateLimit = createRateLimitMiddleware(sessionLimiter, {
  message: 'Too many requests, please try again shortly',
})

const credentialsPerAccount = createRateLimitMiddleware(authLimiter, {
  message: 'Too many attempts for this account, please try again in 15 minutes',
  keyResolver: ipEmailIdentifier,
  failClosed: true,
})

const credentialsPerIp = createRateLimitMiddleware(authIpLimiter, {
  message: 'Too many attempts from this network, please try again in 15 minutes',
  failClosed: true,
})

/**
 * Credential-guessing routes (login, register, reset, verify). Two layers, both
 * fail-closed: a wide per-IP cap (stops spraying many accounts) and a tight
 * per-IP-per-email cap (stops guessing one account). People sharing an IP —
 * an office, campus or carrier NAT — no longer share one small budget.
 */
export const credentialsRateLimit = createMiddleware<AppEnv>(async (c, next) => {
  let passedIp = false
  const ipResult = await credentialsPerIp(c, async () => {
    passedIp = true
  })
  if (!passedIp) return ipResult as Response
  return credentialsPerAccount(c, next)
})

export const loginHintRateLimit = createRateLimitMiddleware(loginHintLimiter, {
  message: 'Too many requests',
})

export const apiRateLimit = createRateLimitMiddleware(apiLimiter, {
  message: 'Too many requests, please try again later',
  keyResolver: signedInUserOrIp,
})

/** A 6-digit code is guessable without a tight limit. Per user, so it follows them across networks. */
export const mfaRateLimit = createRateLimitMiddleware(authLimiter, {
  message: 'Too many attempts, please try again in 15 minutes',
  keyResolver: userIdentifier,
  failClosed: true,
})

/** Per-user rate limit for Gemini-backed Torabot chat. Requires `authenticate` first. */
export const torabotRateLimit = createRateLimitMiddleware(torabotLimiter, {
  message: 'Too many Torabot requests — please wait a moment and try again.',
  keyResolver: userIdentifier,
})

/** The same cap for food estimates, counted apart so logging a day's meals does not use up the chat. */
export const foodEstimateRateLimit = createRateLimitMiddleware(torabotLimiter, {
  message: 'Too many food estimates — please wait a while and try again.',
  keyResolver: async (c) => `food:${await userIdentifier(c)}`,
})
