import { createMiddleware } from 'hono/factory'
import type { UserType } from '@prisma/client'
import { AppError } from '../errors/AppError.js'
import { isAccessTokenBlacklisted } from '../redis/accessTokenBlacklist.js'
import { resolveAuthUserForToken } from '../redis/authTokenCache.js'
import { ensureDbUser } from '../services/auth/bootstrap.js'
import { deriveUsernameFromIdentity } from '../services/auth/username.js'
import type { AppEnv } from '../types/context.js'

/**
 * Everything an admin account may reach; the rest of the API is the member app.
 * Default-deny, so a new app route is closed to admins without anyone remembering
 * to do it. Staff who want to use the app do so with a normal, personal account.
 */
const ADMIN_ACCOUNT_PATHS = /^\/api\/v1\/(admin|auth|stats|enums)(\/|$)/

export const authenticate = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header('Authorization')
  if (!header?.startsWith('Bearer ')) {
    throw new AppError('Unauthorized', 401, 'UNAUTHORIZED_401')
  }

  const token = header.slice(7)

  if (await isAccessTokenBlacklisted(token)) {
    throw new AppError('Unauthorized', 401, 'UNAUTHORIZED_401')
  }

  const authUser = await resolveAuthUserForToken(token)
  if (!authUser) {
    throw new AppError('Unauthorized', 401, 'UNAUTHORIZED_401')
  }

  const usernameFromAuth = deriveUsernameFromIdentity({
    name:
      (authUser.user_metadata?.username as string) ??
      (authUser.user_metadata?.name as string) ??
      null,
    email: authUser.email,
  })
  const dbUser = await ensureDbUser(authUser.id, usernameFromAuth)

  if (dbUser.deletedAt) {
    throw new AppError('Unauthorized', 401, 'UNAUTHORIZED_401')
  }

  if (dbUser.status !== 'ACTIVE') {
    throw new AppError('Account is not active', 403, 'ACCOUNT_INACTIVE_403')
  }

  if ((dbUser.type === 'ADMIN' || dbUser.type === 'SUPER_ADMIN') && !ADMIN_ACCOUNT_PATHS.test(c.req.path)) {
    throw new AppError('Admin accounts cannot use the Fitora app. Please use the admin site.', 403, 'ADMIN_ACCOUNT_APP_FORBIDDEN_403')
  }

  const fullName = dbUser.name ?? null
  c.set('user', {
    userId: authUser.id,
    email: authUser.email ?? '',
    username: dbUser.username,
    fullName,
    name: fullName,
    type: dbUser.type as UserType,
    status: dbUser.status,
    isEmailVerified: Boolean(authUser.email_confirmed_at),
  })

  await next()
})

export const authorize = (...roles: UserType[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user')
    if (!user) {
      throw new AppError('Unauthorized', 401, 'UNAUTHORIZED_401')
    }
    if (!roles.includes(user.type)) {
      throw new AppError('You do not have permission to perform this action', 403, 'FORBIDDEN_403')
    }
    await next()
  })

export const requireVerifiedEmail = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user')
  if (!user?.isEmailVerified) {
    throw new AppError('Please verify your email first', 403, 'EMAIL_NOT_VERIFIED_403')
  }
  await next()
})
