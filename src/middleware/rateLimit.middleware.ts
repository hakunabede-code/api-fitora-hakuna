import { createMiddleware } from 'hono/factory'
import type { Context } from 'hono'
import type { Ratelimit } from '@upstash/ratelimit'
import { authLimiter, loginHintLimiter, apiLimiter, torabotLimiter } from '../config/ratelimit.js'
import type { AppEnv } from '../types/context.js'
import logger from '../config/logger.js'

type KeyResolver = (c: Context<AppEnv>) => string

const ipIdentifier: KeyResolver = (c) =>
  c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'

/**
 * User-keyed identifier for authenticated routes. Falls back to IP so that a
 * misordered middleware chain (rate-limit before authenticate) still returns a
 * usable bucket instead of hammering the shared `unknown` key.
 */
const userIdentifier: KeyResolver = (c) => {
  const user = c.get('user')
  return user?.userId ?? `ip:${ipIdentifier(c)}`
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
    const key = keyResolver(c)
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
 * Fail-open auth limiter. Use for session-continuity routes (`/auth/refresh`,
 * `/auth/oauth-session`) where a Redis outage must not sign everyone out.
 */
export const authRateLimit = createRateLimitMiddleware(authLimiter, {
  message: 'Too many attempts, please try again in 15 minutes',
})

/**
 * Fail-closed limiter for credential-guessing routes. Shares the `rl:auth`
 * bucket with `authRateLimit`, so the per-IP budget is the same — only the
 * Redis-outage behaviour differs.
 */
export const credentialsRateLimit = createRateLimitMiddleware(authLimiter, {
  message: 'Too many attempts, please try again in 15 minutes',
  failClosed: true,
})

export const loginHintRateLimit = createRateLimitMiddleware(loginHintLimiter, {
  message: 'Too many requests',
})

export const apiRateLimit = createRateLimitMiddleware(apiLimiter, {
  message: 'Too many requests, please try again later',
})

/** Per-user rate limit for Gemini-backed Torabot chat. Requires `authenticate` first. */
export const torabotRateLimit = createRateLimitMiddleware(torabotLimiter, {
  message: 'Too many Torabot requests — please wait a moment and try again.',
  keyResolver: userIdentifier,
})
