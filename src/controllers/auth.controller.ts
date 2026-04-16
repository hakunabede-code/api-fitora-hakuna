import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../utils/response.js'
import { AppError } from '../utils/AppError.js'
import * as authService from '../services/auth.service.js'
import { setRefreshCookie, clearRefreshCookie, readRefreshTokenFromRequest, readRefreshTokenFromRequestOrBody } from '../utils/cookies.js'
import { browserOriginFromRequestHeaders } from '../utils/frontendOrigin.js'

export const register = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { name: string; email: string; password: string; studentNumber?: string }
  const requestOrigin = browserOriginFromRequestHeaders((name) => c.req.header(name))
  const result = await authService.register(data, { requestOrigin })
  return response(c, 201, 'Registration successful. Please check your email to verify your account.', result)
}

export const login = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { email: string; password: string }
  const result = await authService.login(data)
  setRefreshCookie(c, result.refreshToken)
  return response(c, 200, 'Login successful', { accessToken: result.accessToken, user: result.user })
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
    const result = await authService.refreshTokens(refreshToken)
    if (result.refreshToken) {
      setRefreshCookie(c, result.refreshToken)
    }
    return response(c, 200, 'Token refreshed successfully', { accessToken: result.accessToken })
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
  await authService.resendVerification(email)
  return response(c, 200, 'Verification email resent. Please check your inbox.')
}

export const forgotPassword = async (c: Context<AppEnv>): Promise<Response> => {
  const { email } = c.get('validatedBody') as { email: string }
  const requestOrigin = browserOriginFromRequestHeaders((name) => c.req.header(name))
  await authService.forgotPassword(email, { requestOrigin })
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
  const data = c.get('validatedBody') as { name: string }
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
    othersSignedOut: result.othersSignedOut,
    securityEmailSent: result.securityEmailSent,
    ...(result.securityEmailFailureReason
      ? { securityEmailFailureReason: result.securityEmailFailureReason }
      : {}),
  })
}
