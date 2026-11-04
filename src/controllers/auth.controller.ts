import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { AppError } from '../errors/AppError.js'
import * as authService from '../services/auth/index.js'
import { setRefreshCookie, clearRefreshCookie, readRefreshTokenFromRequest, readRefreshTokenFromRequestOrBody } from '../helpers/cookies.js'
import { browserOriginFromRequestHeaders } from '../helpers/frontendOrigin.js'
import logger from '../config/logger.js'

export const register = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { username: string; email: string; password: string }
  const requestOrigin = browserOriginFromRequestHeaders((name) => c.req.header(name))
  const result = await authService.register(data, { requestOrigin })
  return response(c, 201, 'Registration successful. Please check your email to verify your account.', result)
}

export const login = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { email: string; password: string }
  const result = await authService.login(data)
  setRefreshCookie(c, result.refreshToken)
  // Also in the body: phones commonly block this cookie, because the site and the
  // API are on different domains. `/auth/refresh` accepts the token either way.
  return response(c, 200, 'Login successful', {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    user: result.user,
  })
}

export const oauthSession = async (c: Context<AppEnv>): Promise<Response> => {
  const { refreshToken, oauthFlow, googleLinkConsent } = c.get('validatedBody') as {
    refreshToken: string
    oauthFlow?: 'login' | 'link' | 'password'
    googleLinkConsent?: boolean
  }
  try {
    const result = await authService.establishOAuthSession(refreshToken, oauthFlow ?? 'login', {
      googleLinkConsent: googleLinkConsent === true,
    })
    setRefreshCookie(c, result.refreshToken)
    return response(c, 200, 'Session established', {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresAt: result.expiresAt,
      user: result.user,
    })
  } catch (e) {
    if (e instanceof AppError && e.errorCode === 'AUTH_EMAIL_CONFLICT_409') {
      clearRefreshCookie(c)
    }
    throw e
  }
}

export const loginHint = async (c: Context<AppEnv>): Promise<Response> => {
  const { email } = c.get('validatedBody') as { email: string }
  const hint = await authService.getLoginHint(email)
  return response(c, 200, 'OK', hint)
}

export const refresh = async (c: Context<AppEnv>): Promise<Response> => {
  const refreshToken = await readRefreshTokenFromRequestOrBody(c)
  if (!refreshToken) {
    return response(c, 401, 'No refresh token', null, 'UNAUTHORIZED_401')
  }
  try {
    const result = await authService.refreshTokens(refreshToken, { includeUser: true })
    if (result.refreshToken) {
      setRefreshCookie(c, result.refreshToken)
    }
    return response(c, 200, 'Token refreshed successfully', {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresAt: result.expiresAt,
      user: result.user,
    })
  } catch (e) {
    if (e instanceof AppError && e.statusCode === 401) {
      clearRefreshCookie(c)
    }
    throw e
  }
}

export const logout = async (c: Context<AppEnv>): Promise<Response> => {
  const token = c.req.header('Authorization')?.slice(7) ?? ''
  const refreshToken = readRefreshTokenFromRequest(c)
  const user = c.get('user')
  await authService.logout(user.userId, token, refreshToken || undefined)
  clearRefreshCookie(c)
  return response(c, 200, 'Logged out successfully')
}

export const resendVerification = async (c: Context<AppEnv>): Promise<Response> => {
  const { email } = c.get('validatedBody') as { email: string }
  const { delivered } = await authService.resendVerification(email)
  if (!delivered) {
    logger.warn(
      { email: email.trim().toLowerCase() },
      'resend-verification: delivery failed (check RESEND/FROM_EMAIL, Supabase Auth email, logs)',
    )
    return response(
      c,
      503,
      'We could not send an email right now. Please try again later.',
      null,
      'EMAIL_DELIVERY_FAILED_503',
    )
  }
  return response(c, 200, 'Verification email sent. Please check your inbox (and spam).')
}

export const forgotPassword = async (c: Context<AppEnv>): Promise<Response> => {
  const { email } = c.get('validatedBody') as { email: string }
  const requestOrigin = browserOriginFromRequestHeaders((name) => c.req.header(name))
  const userAgent = c.req.header('user-agent') ?? undefined
  await authService.forgotPassword(email, { requestOrigin, userAgent })
  return response(c, 200, 'If this email is registered, a reset link has been sent.')
}

export const verifyEmail = async (c: Context<AppEnv>): Promise<Response> => {
  const { email, code } = c.get('validatedBody') as { email: string; code: string }
  const result = await authService.verifyEmailWithOtp(email, code)
  return response(
    c,
    200,
    result.alreadyVerified ? 'Email was already verified' : 'Email verified successfully',
    result,
  )
}

export const resetPassword = async (c: Context<AppEnv>): Promise<Response> => {
  const { token, newPassword } = c.get('validatedBody') as { token: string; newPassword: string }
  await authService.resetPasswordWithToken(token, newPassword)
  return response(c, 200, 'Password reset successfully. You can sign in with your new password.')
}

export const getMe = async (c: Context<AppEnv>): Promise<Response> => {
  const accessToken = c.req.header('Authorization')?.startsWith('Bearer ')
    ? c.req.header('Authorization')!.slice(7)
    : undefined
  const user = c.get('user')
  const me = await authService.getMe(user.userId, accessToken ? { accessToken } : undefined)
  return response(c, 200, 'Profile retrieved successfully', me)
}

export const updateMe = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { username?: string; name?: string | null }
  const user = c.get('user')
  const updated = await authService.updateMe(user.userId, data)
  return response(c, 200, 'Profile updated successfully', updated)
}

export const updateProfile = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as Record<string, unknown>
  const user = c.get('user')
  const updated = await authService.updateProfile(user.userId, user.type, data as Parameters<typeof authService.updateProfile>[2])
  return response(c, 200, 'Profile updated successfully', updated)
}

export const changePassword = async (c: Context<AppEnv>): Promise<Response> => {
  const { currentPassword, newPassword } = c.get('validatedBody') as { currentPassword?: string; newPassword: string }
  const accessToken = c.req.header('Authorization')?.startsWith('Bearer ')
    ? c.req.header('Authorization')!.slice(7)
    : ''
  if (!accessToken) {
    throw new AppError('Unauthorized', 401, 'UNAUTHORIZED_401')
  }
  const clientIp = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
  const refreshToken = readRefreshTokenFromRequest(c)
  const user = c.get('user')
  const requestOrigin = browserOriginFromRequestHeaders((name) => c.req.header(name))
  const result = await authService.changePassword(user.userId, currentPassword, newPassword, accessToken, {
    userAgent: c.req.header('user-agent'),
    clientIp: clientIp || undefined,
    currentRefreshToken: refreshToken || undefined,
    requestOrigin,
  })
  if (result.refreshToken) {
    setRefreshCookie(c, result.refreshToken)
  }
  return response(c, 200, 'Password changed successfully', {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    othersSignedOut: result.othersSignedOut,
    securityEmailSent: result.securityEmailSent,
    ...(result.securityEmailFailureReason
      ? { securityEmailFailureReason: result.securityEmailFailureReason }
      : {}),
  })
}

export const unlinkGoogle = async (c: Context<AppEnv>): Promise<Response> => {
  const accessToken = c.req.header('Authorization')?.startsWith('Bearer ')
    ? c.req.header('Authorization')!.slice(7)
    : undefined
  const user = c.get('user')
  const me = await authService.unlinkGoogleIdentity(user.userId, accessToken ? { accessToken } : undefined)
  return response(c, 200, 'Google disconnected', me)
}

export const finalizeGoogleDisconnectEmail = async (c: Context<AppEnv>): Promise<Response> => {
  const { password } = c.get('validatedBody') as { password: string }
  const user = c.get('user')
  const me = await authService.finalizeEmailIdentityForGoogleDisconnect(user.userId, password)
  return response(c, 200, 'You can disconnect Google now.', me)
}
