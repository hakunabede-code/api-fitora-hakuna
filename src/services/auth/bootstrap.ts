import { userRepository } from '../../repositories/user.repository.js'
import type { UserType } from '@prisma/client'

interface BootstrappedUser {
  type: UserType
  status: string
  deletedAt: Date | null
  username: string
  name: string | null
}

/**
 * Ensures a Prisma `users` row exists for the given Supabase Auth user.
 * Called once per request during authentication. Keeps the middleware
 * free of direct Prisma calls per architectural rules.
 */
export async function ensureDbUser(
  userId: string,
  usernameFromAuth: string,
): Promise<BootstrappedUser> {
  let dbUser = await userRepository.findUnique({
    where: { userId },
    select: { type: true, status: true, deletedAt: true, username: true, name: true },
  })

  if (!dbUser) {
    dbUser = await userRepository.upsert({
      where: { userId },
      create: { userId, type: 'ATHLETE', status: 'ACTIVE', username: usernameFromAuth, name: null },
      update: {},
      select: { type: true, status: true, deletedAt: true, username: true, name: true },
    })
  }

  if (!dbUser.username) {
    await userRepository.update({
      where: { userId },
      data: { username: usernameFromAuth },
    })
  }

  return dbUser
}
