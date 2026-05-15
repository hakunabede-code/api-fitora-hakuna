import { Prisma } from '@prisma/client'
import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import {
  invalidateLeaderboardCaches,
  invalidateWeeklyStatsCaches,
} from './cacheInvalidation.service.js'
import { startOfWeekUTC, upsertWeeklyStatsFromActivities } from './weeklyStats.service.js'
import logger from '../config/logger.js'

function canManageAll(userType: UserType) {
  return userType === 'ADMIN' || userType === 'SUPER_ADMIN'
}

async function syncActivityDerivedStats(userId: string, startedAt: Date): Promise<void> {
  const weekStart = startOfWeekUTC(startedAt)
  try {
    await upsertWeeklyStatsFromActivities(userId, weekStart)
  } catch (e) {
    logger.warn({ err: (e as Error).message, userId }, 'Weekly stats upsert from activity failed')
  }
}

async function invalidateActivityReadCaches(userId: string): Promise<void> {
  await Promise.allSettled([
    invalidateLeaderboardCaches(),
    invalidateWeeklyStatsCaches(userId),
  ])
}

function activityListSelect(withUser: boolean): Prisma.ActivitySelect {
  const base: Prisma.ActivitySelect = {
    id: true,
    userId: true,
    type: true,
    title: true,
    distance: true,
    duration: true,
    calories: true,
    /** Needed for history / feed thumbnails (map polyline). */
    route: true,
    isPublic: true,
    startedAt: true,
    endedAt: true,
    createdAt: true,
    post: { select: { id: true } },
  }
  if (!withUser) return base
  return {
    ...base,
    user: { select: { userId: true, name: true, type: true } },
  }
}

export async function listActivities(
  actorUserId: string,
  actorType: UserType,
  query: { page: number; limit: number; userId?: string; publicOnly?: boolean },
) {
  const skip = (query.page - 1) * query.limit
  if (query.publicOnly) {
    const [rows, total] = await Promise.all([
      db.activity.findMany({
        where: { isPublic: true },
        orderBy: { startedAt: 'desc' },
        skip,
        take: query.limit,
        select: activityListSelect(true),
      }),
      db.activity.count({ where: { isPublic: true } }),
    ])
    return { items: rows, total }
  }

  const targetUserId =
    query.userId && canManageAll(actorType) ? query.userId : actorUserId

  const showUser = targetUserId !== actorUserId

  const [rows, total] = await Promise.all([
    db.activity.findMany({
      where: { userId: targetUserId },
      orderBy: { startedAt: 'desc' },
      skip,
      take: query.limit,
      select: activityListSelect(showUser),
    }),
    db.activity.count({ where: { userId: targetUserId } }),
  ])

  return { items: rows, total }
}

export async function createActivity(
  userId: string,
  userType: UserType,
  data: {
    type: 'RUNNING' | 'CYCLING' | 'WALKING' | 'HIKING'
    title: string
    distance: number
    duration: number
    calories: number
    avgPace: number
    avgSpeed: number
    elevGain: number
    route: Prisma.InputJsonValue
    splits?: Prisma.InputJsonValue | null
    isPublic?: boolean
    startedAt: Date
    endedAt: Date
  },
) {
  if (userType !== 'ATHLETE') {
    throw new AppError('Only athletes can log activities', 403, 'FORBIDDEN_403')
  }

  const row = await db.activity.create({
    data: {
      userId,
      type: data.type,
      title: data.title,
      distance: data.distance,
      duration: data.duration,
      calories: data.calories,
      avgPace: data.avgPace,
      avgSpeed: data.avgSpeed,
      elevGain: data.elevGain,
      route: data.route,
      splits: data.splits ?? undefined,
      isPublic: data.isPublic ?? true,
      startedAt: data.startedAt,
      endedAt: data.endedAt,
    },
    include: {
      user: { select: { userId: true, name: true, type: true } },
    },
  })
  await invalidateActivityReadCaches(userId)
  await syncActivityDerivedStats(userId, data.startedAt)
  return row
}

export async function getActivityById(id: string, actorUserId: string, actorType: UserType) {
  const row = await db.activity.findUnique({
    where: { id },
    include: {
      user: { select: { userId: true, name: true, type: true } },
    },
  })
  if (!row) {
    throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
  }
  const canSee =
    row.isPublic ||
    row.userId === actorUserId ||
    canManageAll(actorType)
  if (!canSee) {
    throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
  }
  return row
}

export async function updateActivity(
  id: string,
  actorUserId: string,
  actorType: UserType,
  data: Partial<{
    type: 'RUNNING' | 'CYCLING' | 'WALKING' | 'HIKING'
    title: string
    distance: number
    duration: number
    calories: number
    avgPace: number
    avgSpeed: number
    elevGain: number
    route: Prisma.InputJsonValue
    splits: Prisma.InputJsonValue | null
    isPublic: boolean
    startedAt: Date
    endedAt: Date
  }>,
) {
  const existing = await db.activity.findUnique({ where: { id } })
  if (!existing) {
    throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
  }
  if (existing.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('You do not have permission to update this activity', 403, 'FORBIDDEN_403')
  }

  const { splits, ...rest } = data
  const updateData: Prisma.ActivityUpdateInput = { ...rest }
  if (splits !== undefined) {
    updateData.splits = splits === null ? Prisma.JsonNull : splits
  }

  const row = await db.activity.update({
    where: { id },
    data: updateData,
    include: {
      user: { select: { userId: true, name: true, type: true } },
    },
  })
  await invalidateActivityReadCaches(existing.userId)
  await syncActivityDerivedStats(existing.userId, row.startedAt)
  return row
}

export async function deleteActivity(id: string, actorUserId: string, actorType: UserType) {
  const existing = await db.activity.findUnique({ where: { id } })
  if (!existing) {
    throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
  }
  if (existing.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('You do not have permission to delete this activity', 403, 'FORBIDDEN_403')
  }
  await db.activity.delete({ where: { id } })
  await invalidateActivityReadCaches(existing.userId)
  await syncActivityDerivedStats(existing.userId, existing.startedAt)
}
