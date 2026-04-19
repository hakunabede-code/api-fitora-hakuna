import { createMiddleware } from 'hono/factory'
import type { z } from 'zod'
import { env } from '../config/env.js'
import { AppError } from '../errors/AppError.js'
import type { AppEnv } from '../types/context.js'

/**
 * Replaces Multer. Parses multipart body, extracts the `file` field into
 * `c.get('uploadedFile')`, and optionally validates the remaining text fields
 * against a Zod schema (stored as `validatedBody`).
 */
export const handleUpload = <T extends z.ZodType>(bodySchema?: T) =>
  createMiddleware<AppEnv>(async (c, next): Promise<Response | void> => {
    // Do not use `parseBody({ dot: true })` — nested keys enable `__proto__` pollution (Hono advisory).
    const body = await c.req.parseBody()
    const file = body['file']

    if (!file || typeof file === 'string') {
      throw new AppError('No file uploaded', 400, 'NO_FILE_400')
    }

    if (file.size > env.MAX_UPLOAD_BYTES) {
      throw new AppError('File size exceeds the allowed limit', 400, 'UPLOAD_LIMIT_FILE_SIZE_400')
    }

    const buffer = Buffer.from(await file.arrayBuffer())

    c.set('uploadedFile', {
      buffer,
      originalname: file.name,
      mimetype: file.type,
      size: file.size,
    })

    if (bodySchema) {
      const fields: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(body)) {
        if (k !== 'file') fields[k] = v
      }
      const result = bodySchema.safeParse(fields)
      if (!result.success) {
        const errors = result.error.issues.map((issue) => ({
          field: issue.path.length > 0 ? issue.path.join('.') : 'field',
          message: issue.message,
        }))
        return c.json({
          statusCode: 400,
          success: false,
          message: 'Validation failed',
          errorCode: 'VALIDATION_ERROR_400',
          timestamp: new Date().toISOString(),
          errors,
        }, 400)
      }
      c.set('validatedBody', result.data)
    }

    await next()
  })
