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
}

const createRateLimitMiddleware = (
  limiter: Ratelimit,
  { message = 'Too many requests, please try again later', keyResolver = ipIdentifier }: RateLimitOptions = {},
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
      logger.error({ err, identifier: key }, 'Rate limiter unavailable — allowing request')
      await next()
    }
  })

export const authRateLimit = createRateLimitMiddleware(authLimiter, {
  message: 'Too many attempts, please try again in 15 minutes',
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
