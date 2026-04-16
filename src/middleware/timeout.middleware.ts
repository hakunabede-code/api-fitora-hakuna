import { createMiddleware } from 'hono/factory'
import type { AppEnv } from '../types/context.js'

export const timeout = (ms: number) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), ms)
    c.set('abortSignal', ac.signal)
    try {
      await Promise.race([
        next(),
        new Promise<never>((_, reject) => {
          ac.signal.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('Request timeout'), { code: 'REQUEST_TIMEOUT' })),
            { once: true },
          )
        }),
      ])
      return
    } catch (e) {
      if (e && typeof e === 'object' && (e as { code?: string }).code === 'REQUEST_TIMEOUT') {
        return c.json(
          {
            statusCode: 408,
            success: false,
            message: 'Request timeout',
            errorCode: 'REQUEST_TIMEOUT_408',
            timestamp: new Date().toISOString(),
            errors: [],
          },
          408,
        )
      }
      throw e
    } finally {
      clearTimeout(t)
    }
  })
