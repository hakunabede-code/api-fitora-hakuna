import type { UserStatus, UserType } from '@prisma/client'
import { AppError } from '../errors/AppError.js'
import { userRepository } from '../repositories/user.repository.js'
import { getDashboardStats } from './stats.service.js'

const ADMIN_ROLES: UserType[] = ['ADMIN', 'SUPER_ADMIN']

export async function getAdminDashboard() {
  return getDashboardStats()
}

export async function listAdminUsers(query: {
  page: number
  limit: number
  search?: string
  type?: UserType
  status?: UserStatus
  /** Set when a super admin searched for an exact email that belongs to this user. */
  emailMatchUserId?: string
}) {
  const { page, limit, search, type, status, emailMatchUserId } = query
  const skip = (page - 1) * limit

  const where = {
    deletedAt: null,
    ...(type ? { type } : {}),
    ...(status ? { status } : {}),
    ...(search
      ? {
          OR: [
            { username: { contains: search, mode: 'insensitive' as const } },
            { name: { contains: search, mode: 'insensitive' as const } },
            ...(emailMatchUserId ? [{ userId: emailMatchUserId }] : []),
          ],
        }
      : {}),
  }

  const [items, total] = await Promise.all([
    userRepository.findMany({
      where,
      select: {
        userId: true,
        username: true,
        name: true,
        type: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    userRepository.count({ where }),
  ])

  return { items, total, page, limit }
}

export async function updateAdminUser(
  actorUserId: string,
  actorType: UserType,
  targetUserId: string,
  body: { status?: UserStatus; type?: UserType },
) {
  const target = await userRepository.findUnique({
    where: { userId: targetUserId },
    select: { userId: true, type: true, status: true, deletedAt: true },
  })

  if (!target || target.deletedAt) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }

  if (body.type !== undefined && actorType !== 'SUPER_ADMIN') {
    throw new AppError('Only super admins can change user roles', 403, 'FORBIDDEN_403')
  }

  // Never through this API, even for a super admin: a stolen session must not be
  // able to mint a second one. If it is ever needed, it is done in Supabase directly.
  if (body.type === 'SUPER_ADMIN' && target.type !== 'SUPER_ADMIN') {
    throw new AppError('Super admin cannot be granted from here', 403, 'FORBIDDEN_403')
  }

  if (target.type === 'SUPER_ADMIN' && body.type !== undefined && body.type !== 'SUPER_ADMIN') {
    const others = await userRepository.count({
      where: { type: 'SUPER_ADMIN', deletedAt: null, userId: { not: targetUserId } },
    })
    if (others === 0) {
      throw new AppError('Promote another super admin first: this is the last one', 409, 'LAST_SUPER_ADMIN_409')
    }
  }

  if (targetUserId === actorUserId && body.status === 'SUSPENDED') {
    throw new AppError('You cannot suspend your own account', 403, 'FORBIDDEN_403')
  }

  if (
    targetUserId === actorUserId &&
    body.type !== undefined &&
    !ADMIN_ROLES.includes(body.type)
  ) {
    throw new AppError('You cannot remove your own admin access', 403, 'FORBIDDEN_403')
  }

  // Team members moderate members, not each other.
  if (actorType === 'ADMIN' && ADMIN_ROLES.includes(target.type)) {
    throw new AppError('Only a super admin can change staff accounts', 403, 'FORBIDDEN_403')
  }

  return userRepository.update({
    where: { userId: targetUserId },
    data: {
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.type !== undefined ? { type: body.type } : {}),
    },
    select: {
      userId: true,
      username: true,
      name: true,
      type: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  })
}


/**
 * Soft-delete a user. **Super admin only** — the route enforces this too, but a
 * service that grants irreversible-looking power should not depend on its
 * caller getting the middleware right.
 *
 * Soft, not hard: `deletedAt` is already indexed and checked on every
 * authenticated request (`auth.middleware.ts`), so setting it locks the account
 * out on the very next call. A hard delete would cascade through posts,
 * activities, comments and messages with no way back — that is a data-retention
 * decision, not a moderation action.
 *
 * `status` drops to `INACTIVE` alongside it so anything reading status without
 * checking `deletedAt` still sees a disabled account.
 */
export async function softDeleteAdminUser(
  actorUserId: string,
  actorType: UserType,
  targetUserId: string,
) {
  if (actorType !== 'SUPER_ADMIN') {
    throw new AppError('Only super admins can delete users', 403, 'FORBIDDEN_403')
  }

  if (targetUserId === actorUserId) {
    throw new AppError('You cannot delete your own account', 403, 'FORBIDDEN_403')
  }

  const target = await userRepository.findUnique({
    where: { userId: targetUserId },
    select: { userId: true, type: true, deletedAt: true },
  })

  if (!target || target.deletedAt) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }

  /**
   * Deleting the last super admin would leave nobody able to assign roles or
   * delete users ever again — an unrecoverable lockout, since role changes are
   * themselves super-admin-only.
   */
  if (target.type === 'SUPER_ADMIN') {
    const remaining = await userRepository.count({
      where: { type: 'SUPER_ADMIN', deletedAt: null, userId: { not: targetUserId } },
    })
    if (remaining === 0) {
      throw new AppError(
        'Cannot delete the last super admin',
        409,
        'LAST_SUPER_ADMIN_409',
      )
    }
  }

  return userRepository.update({
    where: { userId: targetUserId },
    data: { deletedAt: new Date(), status: 'INACTIVE' },
    select: {
      userId: true,
      username: true,
      name: true,
      type: true,
      status: true,
      deletedAt: true,
    },
  })
}
