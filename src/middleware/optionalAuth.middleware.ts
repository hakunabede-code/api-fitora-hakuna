import { createMiddleware } from 'hono/factory'
import type { UserType } from '@prisma/client'
import { isAccessTokenBlacklisted } from '../redis/accessTokenBlacklist.js'
import { resolveAuthUserForToken } from '../redis/authTokenCache.js'
import { ensureDbUser } from '../services/auth/bootstrap.js'
import { deriveUsernameFromIdentity } from '../services/auth/username.js'
import type { AppEnv } from '../types/context.js'

/** Sets `user` when a valid Bearer token is present; continues anonymously otherwise. */
export const optionalAuthenticate = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header('Authorization')
  if (!header?.startsWith('Bearer ')) {
    await next()
    return
  }

  const token = header.slice(7)
  try {
    if (await isAccessTokenBlacklisted(token)) {
      await next()
      return
    }

    const authUser = await resolveAuthUserForToken(token)
    if (!authUser) {
      await next()
      return
    }

    const usernameFromAuth = deriveUsernameFromIdentity({
      name:
        (authUser.user_metadata?.username as string) ??
        (authUser.user_metadata?.name as string) ??
        null,
      email: authUser.email,
    })
    const dbUser = await ensureDbUser(authUser.id, usernameFromAuth)

    if (dbUser.deletedAt || dbUser.status !== 'ACTIVE') {
      await next()
      return
    }

    const fullName = dbUser.name ?? null
    c.set('viewer', {
      userId: authUser.id,
      email: authUser.email ?? '',
      username: dbUser.username,
      fullName,
      name: fullName,
      type: dbUser.type as UserType,
      status: dbUser.status,
      isEmailVerified: Boolean(authUser.email_confirmed_at),
    })
  } catch {
    // Invalid token — treat as guest
  }

  await next()
})
