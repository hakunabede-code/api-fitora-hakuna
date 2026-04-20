import { userRepository } from '../../repositories/user.repository.js'
import type { UserType } from '@prisma/client'

interface BootstrappedUser {
  type: UserType
  status: string
  deletedAt: Date | null
  name: string | null
}

/**
 * Ensures a Prisma `users` row exists for the given Supabase Auth user.
 * Called once per request during authentication. Keeps the middleware
 * free of direct Prisma calls per architectural rules.
 */
export async function ensureDbUser(
  userId: string,
  nameFromAuth: string | null,
): Promise<BootstrappedUser> {
  let dbUser = await userRepository.findUnique({
    where: { userId },
    select: { type: true, status: true, deletedAt: true, name: true },
  })

  if (!dbUser) {
    dbUser = await userRepository.upsert({
      where: { userId },
      create: { userId, type: 'ATHLETE', status: 'ACTIVE', name: nameFromAuth },
      update: {},
      select: { type: true, status: true, deletedAt: true, name: true },
    })
  }

  if (!dbUser.name && nameFromAuth) {
    await userRepository.update({
      where: { userId },
      data: { name: nameFromAuth },
    })
  }

  return dbUser
}
