import { createMiddleware } from 'hono/factory'
import logger from '../config/logger.js'
import type { AppEnv } from '../types/context.js'

export const httpLogger = createMiddleware<AppEnv>(async (c, next) => {
  const requestId = c.get('requestId') ?? 'unknown'
  const reqLogger = logger.child({ requestId })
  c.set('reqLogger', reqLogger)

  const start = Date.now()
  await next()
  const ms = Date.now() - start
  const status = c.res.status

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
    reqLogger.error(base)
  } else if (status >= 400) {
    reqLogger.warn(base)
  } else {
    reqLogger.info(base)
  }
})
