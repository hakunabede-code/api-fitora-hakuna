import { supabase, supabaseAdmin } from '../../config/supabase.js'
import { AppError } from '../../errors/AppError.js'
import logger from '../../config/logger.js'
import { blacklistAccessToken } from '../../redis/accessTokenBlacklist.js'
import { rememberAccessToken } from '../../redis/authTokenCache.js'
import {
  finalizeRefreshRotation,
  getUserIdForActiveRefresh,
  registerRefreshTokenFingerprint,
  revokeRefreshTokenFingerprint,
} from '../../redis/refreshTokenRotation.js'
import { userRepository } from '../../repositories/user.repository.js'
import {
  type AuthUser,
  formatSessionUser,
  supabaseSessionExpiresAtIso,
  userInclude,
} from './userPayload.js'
import { hasGoogleIdentity, resolveHasPasswordLogin } from './authIdentities.js'

export type SessionRefreshResult = {
  accessToken: string
  refreshToken: string
  expiresAt: string | null
  user: ReturnType<typeof formatSessionUser> | undefined
}

export const refreshTokens = async (
  oldRefreshToken: string,
  opts?: { includeUser?: boolean },
): Promise<SessionRefreshResult> => {
  const trackedUserId = await getUserIdForActiveRefresh(oldRefreshToken)
  const { data, error } = await supabase.auth.refreshSession({ refresh_token: oldRefreshToken })

  if (error || !data.session || !data.user) {
    if (error) logger.warn({ supabaseError: error.message }, 'Supabase refreshSession failed')
    throw new AppError('Invalid refresh token', 401, 'UNAUTHORIZED_401')
  }

  if (trackedUserId && trackedUserId !== data.user.id) {
    throw new AppError('Invalid refresh token', 401, 'UNAUTHORIZED_401')
  }

  const newRefreshToken = data.session.refresh_token ?? oldRefreshToken

  if (trackedUserId) {
    await finalizeRefreshRotation(oldRefreshToken, newRefreshToken, data.user.id)
  } else if (newRefreshToken) {
    await registerRefreshTokenFingerprint(newRefreshToken, data.user.id)
  }

  let user: ReturnType<typeof formatSessionUser> | undefined
  if (opts?.includeUser) {
    const dbUser = await userRepository.findUnique({
      where: { userId: data.user.id },
      include: userInclude,
    })
    if (dbUser) {
      const authUser = data.user
      const googleLinked = hasGoogleIdentity(authUser.identities)
      const hasPassword = resolveHasPasswordLogin({
        identities: authUser.identities,
        lastPasswordChangeAt: dbUser.lastPasswordChangeAt,
        accessToken: data.session.access_token,
        appMetadataProviders: authUser.app_metadata?.providers as string[] | undefined,
      })

      const authUserFormatted: AuthUser = {
        userId: dbUser.userId,
        email: authUser.email ?? '',
        username: dbUser.username,
        fullName: dbUser.name,
        name: dbUser.name,
        type: dbUser.type,
        status: dbUser.status,
        isEmailVerified: !!authUser.email_confirmed_at,
        hasPasswordLogin: hasPassword,
        hasGoogleLogin: googleLinked,
        emailVerifiedAt: authUser.email_confirmed_at ? new Date(authUser.email_confirmed_at) : null,
        lastLoginAt: authUser.last_sign_in_at ? new Date(authUser.last_sign_in_at) : null,
        createdAt: dbUser.createdAt,
        updatedAt: dbUser.updatedAt,
        profile: dbUser.profile,
        documents: dbUser.documents,
        userGoal: dbUser.userGoal,
      }
      user = formatSessionUser(authUserFormatted)
    }
  }

  rememberAccessToken(data.session.access_token, data.user)
  return {
    accessToken: data.session.access_token,
    refreshToken: newRefreshToken,
    expiresAt: supabaseSessionExpiresAtIso(data.session),
    user,
  }
}

export const logout = async (userId: string, accessToken: string, refreshToken?: string) => {
  await blacklistAccessToken(accessToken)
  const rt = refreshToken?.trim()
  if (rt) {
    await revokeRefreshTokenFingerprint(rt, userId)
  }
  try {
    await supabaseAdmin.auth.admin.signOut(accessToken)
  } catch {
    // Token may already be invalid
  }
}
