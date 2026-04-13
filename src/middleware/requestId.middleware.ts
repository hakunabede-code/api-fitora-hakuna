import { createMiddleware } from 'hono/factory'
import crypto from 'node:crypto'
import type { AppEnv } from '../types/context.js'

export const requestId = createMiddleware<AppEnv>(async (c, next) => {
  const incoming = c.req.header('x-request-id')?.trim()
  const id = incoming && incoming.length > 0 ? incoming : crypto.randomUUID()
  c.set('requestId', id)
  c.header('x-request-id', id)
  await next()
})
