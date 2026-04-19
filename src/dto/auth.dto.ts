/**
 * Typed API shapes for auth-related responses (not raw Prisma rows).
 * Use these in controllers/services when mapping to JSON.
 */

export type AuthUserPublic = {
  userId: string
  type: string
  status: string
  name: string | null
  email: string
}

export type MeResponse = AuthUserPublic & {
  profile?: Record<string, unknown> | null
  student?: Record<string, unknown> | null
  lecturer?: Record<string, unknown> | null
  headLecturer?: Record<string, unknown> | null
}

export type TokensPayload = {
  accessToken: string
  refreshToken?: string
  expiresIn?: number
}

export type LoginSuccessResponse = {
  user: AuthUserPublic
  tokens?: TokensPayload
}
