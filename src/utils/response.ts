import type { Context } from 'hono'
import type { ErrorDetail } from './AppError.js'
import logger from './logger.js'

type PaginationMeta = {
  page: number
  limit: number
  total: number
  totalPages: number
  hasNext: boolean
  hasPrev: boolean
}

type PaginationLinks = {
  self: string
  next: string | null
  prev: string | null
  first: string
  last: string
}

export const response = (
  c: Context,
  statusCode: number,
  message: string,
  data: unknown = null,
  errorCode: string | null = null,
  errors: ErrorDetail[] = [],
  meta?: PaginationMeta,
  links?: PaginationLinks,
): Response => {
  const success = statusCode < 400
  const resBody: Record<string, unknown> = { statusCode, success, message }

  if (data !== null && data !== undefined) {
    resBody.data = data
  }

  if (meta) resBody.meta = meta
  if (links) resBody.links = links

  if (!success && errorCode) {
    resBody.errorCode = errorCode
    resBody.timestamp = new Date().toISOString()
    resBody.errors = errors
  }

  if (!success && statusCode < 500 && errorCode) {
    const requestId = (c.get as (key: string) => string | undefined)('requestId') ?? ''
    logger.warn({
      type: 'api_client_error',
      message,
      errorCode,
      statusCode,
      method: c.req.method,
      path: c.req.path,
      requestId,
    })
  }

  return c.json(resBody, statusCode as 200)
}
