import type { UserType, UserStatus } from '@prisma/client'

export type TokenPayload = {
  userId: string
  email: string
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
    user: TokenPayload
    validatedBody: unknown
    validatedParams: unknown
    validatedQuery: unknown
    uploadedFile: UploadedFile
  }
}
