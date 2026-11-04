import type { TrainerStatus, UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { invalidateProfileMeCache } from './auth/profile.service.js'

export type TrainerAction = 'APPROVE' | 'SUSPEND' | 'REJECT' | 'REINSTATE'

export async function listTrainers(query: { page: number; limit: number; status?: TrainerStatus; search?: string }) {
  const { page, limit, status, search } = query
  const where = {
    user: {
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { username: { contains: search, mode: 'insensitive' as const } },
              { name: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    },
    ...(status ? { status } : {}),
  }
  const [rows, total] = await Promise.all([
    db.trainerProfile.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        userId: true,
        tagline: true,
        yearsExp: true,
        specializations: true,
        gymName: true,
        area: true,
        status: true,
        paidAt: true,
        approvedAt: true,
        rejectedReason: true,
        createdAt: true,
        user: { select: { username: true, name: true } },
        _count: { select: { reviews: true } },
      },
    }),
    db.trainerProfile.count({ where }),
  ])
  const items = rows.map(({ user, _count, ...row }) => ({
    ...row,
    username: user.username,
    name: user.name,
    reviews: _count.reviews,
  }))
  return { items, total, page, limit }
}

/**
 * The directory only lists `APPROVED` profiles whose user type is `TRAINER`, so
 * both move together. A suspended or rejected trainer becomes a normal member
 * (their account and profile stay). Reinstating someone who never paid puts them
 * back to `PENDING`, so they finish the normal flow instead of skipping it.
 *
 * Approving is **super admin only**: trainers deal with members directly, so
 * letting someone in is a bigger call than taking them out. It also sets `paidAt`,
 * because that is what makes a trainer active across the API and the app today.
 * While there is no payment gateway it means "activated", not "money received".
 */
export async function changeTrainerStatus(actorType: UserType, userId: string, action: TrainerAction, reason?: string) {
  if (action === 'APPROVE' && actorType !== 'SUPER_ADMIN') {
    throw new AppError('Only a super admin can approve trainers', 403, 'FORBIDDEN_403')
  }
  const profile = await db.trainerProfile.findUnique({
    where: { userId },
    select: { status: true, paidAt: true, user: { select: { username: true } } },
  })
  if (!profile) throw new AppError('Trainer not found', 404, 'TRAINER_PROFILE_NOT_FOUND_404')

  const allowedFrom: Record<TrainerAction, TrainerStatus[]> = {
    APPROVE: ['PENDING'],
    SUSPEND: ['APPROVED'],
    REJECT: ['PENDING'],
    REINSTATE: ['SUSPENDED', 'REJECTED'],
  }
  if (!allowedFrom[action].includes(profile.status)) {
    throw new AppError(`Cannot ${action.toLowerCase()} a trainer who is ${profile.status.toLowerCase()}`, 409, 'TRAINER_STATUS_CONFLICT_409')
  }

  const now = new Date()
  const data =
    action === 'APPROVE'
      ? { status: 'APPROVED' as const, approvedAt: now, paidAt: profile.paidAt ?? now }
      : action === 'SUSPEND'
      ? { status: 'SUSPENDED' as const }
      : action === 'REJECT'
        ? { status: 'REJECTED' as const, rejectedAt: now, rejectedReason: reason ?? null }
        : profile.paidAt
          ? { status: 'APPROVED' as const, approvedAt: now, rejectedAt: null, rejectedReason: null }
          : { status: 'PENDING' as const, rejectedAt: null, rejectedReason: null }

  // `updateMany` on the expected type: an account staff have since made an admin stays an admin.
  const userTypeChange =
    data.status === 'APPROVED'
      ? db.user.updateMany({ where: { userId, type: 'ATHLETE' }, data: { type: 'TRAINER' } })
      : db.user.updateMany({ where: { userId, type: 'TRAINER' }, data: { type: 'ATHLETE' } })

  const [updated] = await db.$transaction([
    db.trainerProfile.update({ where: { userId }, data, select: { userId: true, status: true } }),
    userTypeChange,
  ])
  await invalidateProfileMeCache(userId)
  return { ...updated, username: profile.user.username }
}
