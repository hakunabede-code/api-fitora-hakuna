import type { ErrorHandler } from 'hono'
import type { AppEnv } from '../types/context.js'
import { AppError } from '../errors/AppError.js'
import logger from '../config/logger.js'

export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get('requestId') ?? ''

  if (err instanceof AppError) {
    const statusCode = err.statusCode
    if (statusCode >= 500) {
      logger.error({
        type: 'api_error_response',
        severity: 'error',
        message: err.message,
        errorCode: err.errorCode,
        statusCode,
        stack: err.stack,
        method: c.req.method,
        path: c.req.path,
        requestId,
      })
    }

    const body: Record<string, unknown> = {
      statusCode,
      success: false,
      message: err.message,
      errorCode: err.errorCode,
      timestamp: new Date().toISOString(),
      errors: err.details ?? [],
    }
    if (err.data !== undefined && err.data !== null) {
      body.data = err.data
    }

    return c.json(body, statusCode as 400)
  }

  logger.error({
    type: 'api_error_response',
    severity: 'error',
    message: (err as Error).message,
    stack: (err as Error).stack,
    method: c.req.method,
    path: c.req.path,
    requestId,
  })

  return c.json({
    statusCode: 500,
    success: false,
    message: 'Internal Server Error',
    errorCode: 'INTERNAL_SERVER_ERROR_500',
    timestamp: new Date().toISOString(),
    errors: [] as unknown[],
  }, 500)
}
