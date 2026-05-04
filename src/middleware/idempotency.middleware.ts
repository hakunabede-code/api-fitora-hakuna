import { createMiddleware } from 'hono/factory'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { redis } from '../config/redis.js'
import type { AppEnv } from '../types/context.js'

const IDEMPOTENCY_TTL_SEC = 86_400
const IN_FLIGHT_TTL_SEC = 30
const IN_FLIGHT_MARKER = '__in_flight__'

export const idempotency = createMiddleware<AppEnv>(async (c, next) => {
  if (!['POST', 'PATCH', 'PUT'].includes(c.req.method)) {
    await next()
    return
  }

  const key = c.req.header('Idempotency-Key')
  if (!key) {
    await next()
    return
  }

  if (key.length > 128) {
    return c.json({
      statusCode: 400,
      success: false,
      message: 'Idempotency-Key too long',
      errorCode: 'IDEMPOTENCY_KEY_TOO_LONG_400',
      timestamp: new Date().toISOString(),
      errors: [],
    }, 400)
  }

  const userId = c.var?.user?.userId ?? 'anon'
  const cacheKey = `idempotency:${userId}:${key}`

  const existing = await redis.get<string>(cacheKey)
  if (existing) {
    if (existing === IN_FLIGHT_MARKER) {
      return c.json({ success: false, message: 'Duplicate request in progress' }, 409)
    }
    try {
      const parsed = JSON.parse(existing) as { status: number; body: unknown }
      return c.json(parsed.body as never, parsed.status as ContentfulStatusCode, {
        'X-Idempotent-Replayed': 'true',
      })
    } catch {
      // fall through — treat as miss
    }
  }

  const acquired = await redis.set(cacheKey, IN_FLIGHT_MARKER, {
    ex: IN_FLIGHT_TTL_SEC,
    nx: true,
  })
  if (!acquired) {
    const again = await redis.get<string>(cacheKey)
    if (again && again !== IN_FLIGHT_MARKER) {
      try {
        const parsed = JSON.parse(again) as { status: number; body: unknown }
        return c.json(parsed.body as never, parsed.status as ContentfulStatusCode, {
          'X-Idempotent-Replayed': 'true',
        })
      } catch {
        /* empty */
      }
    }
    return c.json({ success: false, message: 'Duplicate request in progress' }, 409)
  }

  try {
    await next()
  } catch (err) {
    await redis.del(cacheKey)
    throw err
  }

  const status = c.res.status
  const text = await c.res.clone().text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      await redis.del(cacheKey)
      return
    }
  }

  await redis.set(cacheKey, JSON.stringify({ status, body }), { ex: IDEMPOTENCY_TTL_SEC })
  return
})
