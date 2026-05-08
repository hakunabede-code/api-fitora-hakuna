import { userRepository } from '../../repositories/user.repository.js'
import { supabase } from '../../config/supabase.js'
import { resolvePublicWebBaseForEmailLinks } from '../../helpers/frontendOrigin.js'
import { AppError } from '../../errors/AppError.js'
import logger from '../../config/logger.js'
import { registerRefreshTokenFingerprint } from '../../redis/refreshTokenRotation.js'
import {
  hasGoogleIdentity,
  isOAuthOnlyUser,
  resolveHasPasswordLogin,
} from './authIdentities.js'
import { findAuthUserByEmail } from './authUserLookup.js'
import { tryLinkEmailIdentityWithClientUpdatePassword } from './supabaseEmailIdentityRepair.js'
import {
  type AuthUser,
  authTimestampToDate,
  formatUserResponse,
  userInclude,
  throwDuplicateEmailConflict,
} from './userPayload.js'
import {
  supabaseFailureDetail,
  throwMappedSupabaseClientAuthError,
} from '../../errors/supabaseAuthErrorMap.js'
import { deriveUsernameFromIdentity } from './username.js'

export const register = async (
  data: {
    username: string
    email: string
    password: string
  },
  opts?: { requestOrigin?: string },
) => {
  const normalizedUsername = data.username.trim().toLowerCase()
  const existingUsername = await userRepository.findUnique({
    where: { username: normalizedUsername },
    select: { userId: true },
  })
  if (existingUsername) {
    throw new AppError(
      'Username is already taken',
      409,
      'USERNAME_TAKEN_409',
      [{ field: 'username', message: 'Username is already taken' }],
    )
  }
  const frontendOrigin = resolvePublicWebBaseForEmailLinks({ requestOrigin: opts?.requestOrigin })

  const emailRedirectTo = `${frontendOrigin}/auth/callback?oauth_flow=login`

  const { data: authData, error } = await supabase.auth.signUp({
    email: data.email,
    password: data.password,
    options: {
      data: { username: normalizedUsername },
      /** Opens `/auth/callback` so the browser completes the same session bridge as Google OAuth (implicit hash tokens). */
      emailRedirectTo,
    },
  })

  if (error) {
    const raw = (error.message ?? '').trim()
    const lower = raw.toLowerCase()
    logger.error(
      { supabaseError: raw, status: error.status, emailRedirectTo },
      'Supabase signUp failed',
    )
    if (lower.includes('already registered') || lower.includes('user already registered')) {
      await throwDuplicateEmailConflict(data.email)
    }
    throwMappedSupabaseClientAuthError(error.message, {
      redirectUrl: emailRedirectTo,
      supabaseStatus: error.status,
      supabaseCode: typeof (error as { code?: string }).code === 'string' ? (error as { code: string }).code : undefined,
    })
    throw new AppError(
      supabaseFailureDetail('Registration failed', raw),
      400,
      'REGISTRATION_FAILED_400',
    )
  }

  if (!authData.user) {
    throw new AppError('Registration could not be completed. Please try again.', 400, 'REGISTRATION_FAILED_400')
  }

  if (Array.isArray(authData.user.identities) && authData.user.identities.length === 0) {
    await throwDuplicateEmailConflict(data.email)
  }

  try {
    await userRepository.upsert({
      where: { userId: authData.user.id },
      create: {
        userId: authData.user.id,
        type: 'ATHLETE',
        status: 'ACTIVE',
        username: normalizedUsername,
        name: null,
        passwordSignupAt: new Date(),
      },
      update: { username: normalizedUsername, passwordSignupAt: new Date() },
    })
  } catch (err) {
    const code = (err as { code?: string } | null)?.code
    if (code === 'P2002') {
      throw new AppError(
        'Username is already taken',
        409,
        'USERNAME_TAKEN_409',
        [{ field: 'username', message: 'Username is already taken' }],
      )
    }
    throw err
  }

  return { email: data.email, username: normalizedUsername }
}

export const login = async (data: { email: string; password: string }) => {
  const { data: sessionData, error } = await supabase.auth.signInWithPassword({
    email: data.email,
    password: data.password,
  })

  if (error) {
    logger.warn({ supabaseError: error.message, status: error.status }, 'Supabase signInWithPassword failed')
    throwMappedSupabaseClientAuthError(error.message, {
      supabaseStatus: error.status,
      supabaseCode: typeof (error as { code?: string }).code === 'string' ? (error as { code: string }).code : undefined,
    })
    const msg = (error.message ?? '').toLowerCase()
    const looksLikeEmailNotConfirmed =
      msg.includes('confirm') ||
      msg.includes('confirmation') ||
      msg.includes('not confirmed') ||
      msg.includes('email') && msg.includes('confirm')

    if (looksLikeEmailNotConfirmed) {
      throw new AppError('Please verify your email first', 403, 'EMAIL_NOT_VERIFIED_403')
    }

    const existing = await findAuthUserByEmail(data.email)
    if (existing && isOAuthOnlyUser(existing)) {
      throw new AppError(
        'This account uses Google Sign-In. Please continue with Google.',
        401,
        'OAUTH_ONLY_ACCOUNT_401',
      )
    }

    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS_401')
  }

  if (!sessionData.session || !sessionData.user) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS_401')
  }

  const dbUser = await userRepository.findUnique({
    where: { userId: sessionData.user.id },
    include: userInclude,
  })

  if (!dbUser || dbUser.deletedAt) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS_401')
  }

  if (dbUser.status !== 'ACTIVE') {
    throw new AppError('Account is not active', 403, 'ACCOUNT_INACTIVE_403')
  }

  if (!sessionData.user.email_confirmed_at) {
    throw new AppError('Please verify your email first', 403, 'EMAIL_NOT_VERIFIED_403')
  }

  const usernameFromAuth = deriveUsernameFromIdentity({
    name:
      (sessionData.user.user_metadata?.username as string) ??
      (sessionData.user.user_metadata?.name as string) ??
      null,
    email: sessionData.user.email,
  })
  let username = dbUser.username
  if (!username) {
    await userRepository.update({
      where: { userId: dbUser.userId },
      data: { username: usernameFromAuth },
    })
    username = usernameFromAuth
  }

  const authUser: AuthUser = {
    userId: dbUser.userId,
    email: sessionData.user.email ?? '',
    username,
    fullName: dbUser.name ?? null,
    name: dbUser.name ?? null,
    type: dbUser.type,
    status: dbUser.status,
    isEmailVerified: !!sessionData.user.email_confirmed_at,
    hasPasswordLogin: resolveHasPasswordLogin({
      identities: sessionData.user.identities,
      lastPasswordChangeAt: dbUser.lastPasswordChangeAt,
      accessToken: sessionData.session.access_token,
      appMetadataProviders: sessionData.user.app_metadata?.providers as string[] | undefined,
    }),
    hasGoogleLogin:
      hasGoogleIdentity(sessionData.user.identities),
    emailVerifiedAt: authTimestampToDate(sessionData.user.email_confirmed_at),
    lastLoginAt: authTimestampToDate(sessionData.user.last_sign_in_at),
    createdAt: dbUser.createdAt,
    updatedAt: dbUser.updatedAt,
    profile: dbUser.profile,
    documents: dbUser.documents,
  }

  const refreshToken = sessionData.session.refresh_token ?? ''
  if (refreshToken) {
    await registerRefreshTokenFingerprint(refreshToken, sessionData.user.id)
  }

  const ids = sessionData.user.identities ?? []
  const onlyGoogle =
    ids.length === 1 &&
    typeof ids[0]?.provider === 'string' &&
    ids[0]?.provider === 'google'
  if (onlyGoogle && refreshToken) {
    const ok = await tryLinkEmailIdentityWithClientUpdatePassword({
      accessToken: sessionData.session.access_token,
      refreshToken,
      password: data.password,
      userId: sessionData.user.id,
    })
    if (!ok) {
      logger.warn({ userId: sessionData.user.id }, 'Email-identity repair after login failed')
    }
  }

  return {
    accessToken: sessionData.session.access_token,
    refreshToken,
    user: formatUserResponse(authUser),
  }
}

/** After a failed client password sign-in, suggests whether Google-only (does not confirm "wrong password"). */
export const getLoginHint = async (email: string) => {
  const normalized = email.trim().toLowerCase()
  if (!normalized) return { accountKind: 'none' as const }
  const u = await findAuthUserByEmail(normalized)
  if (!u) return { accountKind: 'none' as const }
  if (isOAuthOnlyUser(u)) return { accountKind: 'oauth_only' as const }
  return { accountKind: 'password' as const }
}
