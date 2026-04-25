/**
 * Typed API shapes for auth-related responses (not raw Prisma rows).
 */

export type AuthUserPublic = {
  userId: string
  type: string
  status: string
  username: string
  fullName: string | null
  name: string | null
  email: string
}

export type MeResponse = AuthUserPublic & {
  profile?: Record<string, unknown> | null
  profilePictureUrl?: string | null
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
