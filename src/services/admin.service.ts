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
}) {
  const { page, limit, search, type, status } = query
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

  if (body.type === 'SUPER_ADMIN' && actorType !== 'SUPER_ADMIN') {
    throw new AppError('Only super admins can assign super admin', 403, 'FORBIDDEN_403')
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

  if (
    actorType === 'ADMIN' &&
    target.type === 'SUPER_ADMIN'
  ) {
    throw new AppError('You cannot modify a super admin', 403, 'FORBIDDEN_403')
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
