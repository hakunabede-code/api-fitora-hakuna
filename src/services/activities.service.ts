import { Prisma } from '@prisma/client'
import type { ActivityType, UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import {
  invalidateChallengeCaches,
  invalidateFeedAfterPostWrite,
  invalidateLeaderboardCaches,
  invalidateWeeklyStatsCaches,
} from './cacheInvalidation.service.js'
import { upsertWeeklyStatsFromActivities } from './weeklyStats.service.js'
import { localWeekStartDate } from '../helpers/appCalendar.js'
import { notifyOvertaken } from './leaderboard-overtake.service.js'
import logger from '../config/logger.js'
import type { MapVisibility } from '../helpers/routePrivacy.js'
import {
  DETAIL_ROUTE_MAX_POINTS,
  serializeActivityForFeedList,
  thinActivityRouteForFeedJson,
} from './feedSerialization.js'

function canManageAll(userType: UserType) {
  return userType === 'ADMIN' || userType === 'SUPER_ADMIN'
}

function scheduleActivityDerivedStats(userId: string, startedAt: Date): void {
  const weekStart = localWeekStartDate(startedAt)
  void upsertWeeklyStatsFromActivities(userId, weekStart).catch((e) => {
    logger.warn({ err: (e as Error).message, userId }, 'Weekly stats upsert from activity failed')
  })
}

function scheduleActivityReadCacheInvalidation(userId: string): void {
  void Promise.allSettled([
    invalidateLeaderboardCaches(),
    invalidateChallengeCaches(),
    invalidateWeeklyStatsCaches(userId),
  ]).catch((e) => {
    logger.warn({ err: (e as Error).message, userId }, 'Activity cache invalidation failed')
  })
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
  query: { page: number; limit: number; userId?: string; publicOnly?: boolean; from?: string },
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
    return {
      items: rows.map((row) =>
        serializeActivityForFeedList(row, row.userId === actorUserId ? undefined : row.id),
      ),
      total,
    }
  }

  const targetUserId =
    query.userId && canManageAll(actorType) ? query.userId : actorUserId

  const showUser = targetUserId !== actorUserId
  const where: Prisma.ActivityWhereInput = {
    userId: targetUserId,
    ...(query.from ? { startedAt: { gte: new Date(query.from) } } : {}),
  }

  const [rows, total] = await Promise.all([
    db.activity.findMany({
      where,
      orderBy: { startedAt: 'desc' },
      skip,
      take: query.limit,
      select: activityListSelect(showUser),
    }),
    db.activity.count({ where }),
  ])

  return {
    items: rows.map((row) => serializeActivityForFeedList(row)),
    total,
  }
}

export async function createActivity(
  userId: string,
  userType: UserType,
  data: {
    type: ActivityType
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
  if (userType !== 'ATHLETE' && userType !== 'TRAINER') {
    throw new AppError('Only athletes and trainers can log activities', 403, 'FORBIDDEN_403')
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
  scheduleActivityReadCacheInvalidation(userId)
  scheduleActivityDerivedStats(userId, data.startedAt)
  void notifyOvertaken(userId, row).catch((e) => {
    logger.warn({ err: (e as Error).message, userId }, 'Leaderboard overtake notice failed')
  })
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
  if (row.userId === actorUserId || canManageAll(actorType)) return row
  return {
    ...row,
    route: thinActivityRouteForFeedJson(row.route, DETAIL_ROUTE_MAX_POINTS, row.id) ?? {},
  }
}

export async function updateActivity(
  id: string,
  actorUserId: string,
  actorType: UserType,
  data: Partial<{
    type: ActivityType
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
    /** Stored on the route: how much of it others see. */
    mapVisibility: MapVisibility
    startedAt: Date
    endedAt: Date
  }>,
) {
  const existing = await db.activity.findUnique({
    where: { id },
    select: { userId: true, startedAt: true, route: true },
  })
  if (!existing) {
    throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
  }
  if (existing.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('You do not have permission to update this activity', 403, 'FORBIDDEN_403')
  }

  const { splits, mapVisibility, ...rest } = data
  const updateData: Prisma.ActivityUpdateInput = { ...rest }
  if (splits !== undefined) {
    updateData.splits = splits === null ? Prisma.JsonNull : splits
  }
  if (mapVisibility !== undefined) {
    const base = (rest.route ?? existing.route) as Prisma.JsonValue
    const route = base && typeof base === 'object' && !Array.isArray(base) ? base : {}
    updateData.route = { ...route, mapVisibility } as Prisma.InputJsonValue
  }

  const row = await db.activity.update({
    where: { id },
    data: updateData,
    include: {
      user: { select: { userId: true, name: true, type: true } },
    },
  })
  scheduleActivityReadCacheInvalidation(existing.userId)
  scheduleActivityDerivedStats(existing.userId, row.startedAt)
  // Feeds carry the route as each viewer may see it: a new choice must reach them now.
  if (mapVisibility !== undefined || rest.route !== undefined) {
    void invalidateFeedAfterPostWrite(existing.userId, 'PUBLIC')
  }
  return row
}

export async function deleteActivity(id: string, actorUserId: string, actorType: UserType) {
  const existing = await db.activity.findUnique({
    where: { id },
    select: { userId: true, startedAt: true },
  })
  if (!existing) {
    throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
  }
  if (existing.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('You do not have permission to delete this activity', 403, 'FORBIDDEN_403')
  }
  await db.activity.delete({ where: { id } })
  scheduleActivityReadCacheInvalidation(existing.userId)
  scheduleActivityDerivedStats(existing.userId, existing.startedAt)
}
