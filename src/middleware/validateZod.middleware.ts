import { createMiddleware } from 'hono/factory'
import type { z } from 'zod'
import type { AppEnv } from '../types/context.js'

export const validateZod = <T extends z.ZodType>(
  schema: T,
  source: 'body' | 'params' | 'query' = 'body',
) => {
  return createMiddleware<AppEnv>(async (c, next): Promise<Response | void> => {
    let data: unknown

    if (source === 'body') {
      try {
        data = await c.req.json()
      } catch {
        return c.json({
          statusCode: 400,
          success: false,
          message: 'Invalid JSON body',
          errorCode: 'INVALID_JSON_400',
          timestamp: new Date().toISOString(),
          errors: [{ field: 'body', message: 'Request body must be valid JSON', code: 'invalid_type' }],
        }, 400)
      }
    } else if (source === 'params') {
      data = c.req.param()
    } else {
      data = c.req.query()
    }

    const result = schema.safeParse(data)

    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : 'root',
        message: issue.message,
        code: issue.code,
      }))
      return c.json({
        statusCode: 422,
        success: false,
        message: 'Validation failed',
        errorCode: 'VALIDATION_ERROR_422',
        timestamp: new Date().toISOString(),
        errors,
      }, 422)
    }

    if (source === 'body') c.set('validatedBody', result.data)
    else if (source === 'params') c.set('validatedParams', result.data)
    else c.set('validatedQuery', result.data)

    await next()
  })
}
