import { createMiddleware } from 'hono/factory'
import logger from '../utils/logger.js'
import type { AppEnv } from '../types/context.js'

export const httpLogger = createMiddleware<AppEnv>(async (c, next) => {
  const start = Date.now()
  await next()
  const ms = Date.now() - start
  const status = c.res.status

  const requestId = c.get('requestId') ?? ''
  const user = c.get('user')

  const base: Record<string, unknown> = {
    method: c.req.method,
    path: c.req.path,
    status,
    ms,
    requestId,
  }
  if (user) {
    base.userId = user.userId
    base.userType = user.type
  }

  if (status >= 500) {
    logger.error(base)
  } else if (status >= 400) {
    logger.warn(base)
  }
})
