import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import { env } from '../config/env.js'
import { AppError } from '../errors/AppError.js'

const MIB = 1024 * 1024

/**
 * The largest JSON body is an activity with its GPS route, whose route is capped at
 * 500 KB by validation; 1 MB leaves room for the rest of the activity.
 */
export const JSON_BODY_LIMIT_BYTES = MIB
/** A file upload: the file itself, plus room for the multipart wrapping and fields. */
export const UPLOAD_BODY_LIMIT_BYTES = env.MAX_UPLOAD_BYTES + MIB

const tooLarge = (): never => {
  throw new AppError('Request body too large', 413, 'PAYLOAD_TOO_LARGE_413')
}
const jsonLimit = bodyLimit({ maxSize: JSON_BODY_LIMIT_BYTES, onError: tooLarge })
const uploadLimit = bodyLimit({ maxSize: UPLOAD_BODY_LIMIT_BYTES, onError: tooLarge })

/**
 * Refuses an oversized body before it is read. Without this, an upload was parsed
 * whole into memory before its size was checked, so one huge request could use up
 * a small server's memory. A declared Content-Length over the limit is refused at
 * once; a body without one is cut off as soon as it passes the limit.
 */
export const requestBodyLimit = createMiddleware(async (c, next) => {
  const type = c.req.header('content-type') ?? ''
  return type.toLowerCase().startsWith('multipart/form-data') ? uploadLimit(c, next) : jsonLimit(c, next)
})
