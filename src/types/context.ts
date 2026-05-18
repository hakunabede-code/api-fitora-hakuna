import type { UserType, UserStatus } from '@prisma/client'
import type { Logger } from 'pino'

export type TokenPayload = {
  userId: string
  email: string
  username: string
  fullName: string | null
  name: string | null
  type: UserType
  status: UserStatus
  isEmailVerified: boolean
}

export type UploadedFile = {
  buffer: Buffer
  originalname: string
  mimetype: string
  size: number
}

export type AppEnv = {
  Variables: {
    requestId: string
    /** Set by `httpLogger` after `requestId` — use in controllers for correlated logs. */
    reqLogger?: Logger
    /** Set by `timeout()` middleware for cooperative cancellation (optional). */
    abortSignal?: AbortSignal
    user: TokenPayload
    /** Set by `optionalAuthenticate` when a valid Bearer token is sent. */
    viewer?: TokenPayload
    validatedBody: unknown
    validatedParams: unknown
    validatedQuery: unknown
    uploadedFile: UploadedFile
  }
}
