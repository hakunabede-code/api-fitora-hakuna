import { Prisma } from '@prisma/client'
import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, cacheGet, cacheSet } from '../helpers/cache.js'
import {
  invalidateLeaderboardCaches,
  invalidateWeeklyStatsCaches,
} from './cacheInvalidation.service.js'
import { startOfWeekUTC, upsertWeeklyStatsFromActivities } from './weeklyStats.service.js'
import logger from '../config/logger.js'
import {
  serializeActivityForFeedList,
  thinActivityRouteForFeedJson,
} from './feedSerialization.js'

function canManageAll(userType: UserType) {
  return userType === 'ADMIN' || userType === 'SUPER_ADMIN'
}

function scheduleActivityDerivedStats(userId: string, startedAt: Date): void {
  const weekStart = startOfWeekUTC(startedAt)
  void upsertWeeklyStatsFromActivities(userId, weekStart).catch((e) => {
    logger.warn({ err: (e as Error).message, userId }, 'Weekly stats upsert from activity failed')
  })
}

function scheduleActivityReadCacheInvalidation(userId: string): void {
  void Promise.allSettled([
    invalidateLeaderboardCaches(),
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

export type ExploreRouteItem = {
  id: string
  title: string
  distance: number
  elevGain: number
  route: Prisma.JsonValue | null
  username: string
  likes: number
  postId: string | null
}

export async function listExploreRoutes(
  viewerId: string,
  query: { page: number; limit: number },
) {
  const cacheKey = `${CACHE_PREFIX}explore-routes:${viewerId}:${query.page}:${query.limit}`
  try {
    const hit = await cacheGet<Awaited<ReturnType<typeof listExploreRoutesUncached>>>(cacheKey)
    if (hit != null) return hit
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis explore-routes cache get failed (fail-open)')
  }

  const data = await listExploreRoutesUncached(query)
  try {
    await cacheSet(cacheKey, data, env.CACHE_EXPLORE_PEOPLE_TTL_SEC)
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis explore-routes cache set failed')
  }
  return data
}

async function listExploreRoutesUncached(query: { page: number; limit: number }) {
  const skip = (query.page - 1) * query.limit
  const limit = query.limit

  type ExploreRouteRow = {
    id: string
    title: string
    distance: number
    elev_gain: number
    route: Prisma.JsonValue
    username: string
    post_id: string | null
    likes: number
  }

  const [itemsRaw, countRows] = await Promise.all([
    db.$queryRaw<ExploreRouteRow[]>(Prisma.sql`
      SELECT
        a.id,
        a.title,
        a.distance_km AS distance,
        a.elev_gain_m AS elev_gain,
        a.route,
        u.username,
        p.id AS post_id,
        COALESCE(lc.like_count, 0)::int AS likes
      FROM public.activities a
      INNER JOIN public.users u ON u.user_id = a.user_id
      LEFT JOIN public.posts p
        ON p.activity_id = a.id AND p.visibility = 'PUBLIC'::"PostVisibility"
      LEFT JOIN (
        SELECT l.post_id, COUNT(*)::int AS like_count
        FROM public.likes l
        GROUP BY l.post_id
      ) lc ON lc.post_id = p.id
      WHERE a.is_public = true
        AND u.deleted_at IS NULL
      ORDER BY COALESCE(lc.like_count, 0) DESC, a.started_at DESC
      LIMIT ${limit}
      OFFSET ${skip}
    `),
    db.$queryRaw<{ count: bigint }[]>(Prisma.sql`
      SELECT COUNT(*)::bigint AS count
      FROM public.activities a
      INNER JOIN public.users u ON u.user_id = a.user_id
      WHERE a.is_public = true
        AND u.deleted_at IS NULL
    `),
  ])

  const total = Number(countRows[0]?.count ?? 0)
  const items: ExploreRouteItem[] = itemsRaw.map((row) => ({
    id: row.id,
    title: row.title,
    distance: row.distance,
    elevGain: row.elev_gain,
    route: thinActivityRouteForFeedJson(row.route),
    username: row.username,
    likes: row.likes,
    postId: row.post_id,
  }))

  return { items, total }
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
    return {
      items: rows.map((row) => serializeActivityForFeedList(row)),
      total,
    }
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

  return {
    items: rows.map((row) => serializeActivityForFeedList(row)),
    total,
  }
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
  scheduleActivityReadCacheInvalidation(userId)
  scheduleActivityDerivedStats(userId, data.startedAt)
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
  const existing = await db.activity.findUnique({
    where: { id },
    select: { userId: true, startedAt: true },
  })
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
  scheduleActivityReadCacheInvalidation(existing.userId)
  scheduleActivityDerivedStats(existing.userId, row.startedAt)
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
