import { createMiddleware } from 'hono/factory'
import type { Ratelimit } from '@upstash/ratelimit'
import { authLimiter, loginHintLimiter, apiLimiter } from '../config/ratelimit.js'
import type { AppEnv } from '../types/context.js'
import logger from '../config/logger.js'

const getIdentifier = (c: { req: { header: (name: string) => string | undefined } }): string =>
  c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'

const createRateLimitMiddleware = (limiter: Ratelimit, message = 'Too many requests, please try again later') =>
  createMiddleware<AppEnv>(async (c, next): Promise<Response | void> => {
    try {
      const { success, limit, remaining, reset, pending } = await limiter.limit(getIdentifier(c))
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
      logger.error({ err, identifier: getIdentifier(c) }, 'Rate limiter unavailable — allowing request')
      await next()
    }
  })

export const authRateLimit = createRateLimitMiddleware(
  authLimiter,
  'Too many attempts, please try again in 15 minutes',
)

export const loginHintRateLimit = createRateLimitMiddleware(loginHintLimiter, 'Too many requests')

export const apiRateLimit = createRateLimitMiddleware(
  apiLimiter,
  'Too many requests, please try again later',
)
