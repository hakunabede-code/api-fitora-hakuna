import type { UserType } from '@prisma/client'
import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, cacheGet, cacheSet, type CachedResult } from '../helpers/cache.js'

export type LeaderboardPeriod = 'week' | 'month' | 'all'
export type LeaderboardMetric = 'distance' | 'calories'

function startOfWeekUTC(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = x.getUTCDay()
  const diff = (day + 6) % 7
  x.setUTCDate(x.getUTCDate() - diff)
  x.setUTCHours(0, 0, 0, 0)
  return x
}

function startOfMonthUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0))
}

function rangeForPeriod(period: LeaderboardPeriod, now = new Date()): { start: Date; end: Date } {
  if (period === 'all') {
    return { start: new Date(0), end: new Date(8640000000000000) }
  }
  const start = period === 'week' ? startOfWeekUTC(now) : startOfMonthUTC(now)
  const end = new Date(start)
  if (period === 'week') {
    end.setUTCDate(end.getUTCDate() + 7)
  } else {
    end.setUTCMonth(end.getUTCMonth() + 1)
  }
  return { start, end }
}

type RankedRow = {
  rank: bigint | null
  userId: string
  username: string | null
  name: string | null
  profilePictureUrl: string | null
  totalKm: number
  totalCal: number
  activities: number
}

type LeaderboardTopPayload = {
  period: LeaderboardPeriod
  metric: LeaderboardMetric
  rangeStart: string
  rangeEnd: string
  top: {
    rank: number
    userId: string
    username: string | null
    name: string | null
    profilePictureUrl: string | null
    totalKm: number
    totalCal: number
    activities: number
  }[]
}

type LeaderboardViewerPayload = {
  rank: number | null
  userId: string
  username: string | null
  name: string | null
  profilePictureUrl: string | null
  totalKm: number
  totalCal: number
  activities: number
}

function mapTopRows(topRows: RankedRow[]) {
  return topRows.map((r) => ({
    rank: Number(r.rank),
    userId: r.userId,
    username: r.username ?? null,
    name: r.name ?? null,
    profilePictureUrl: r.profilePictureUrl?.trim() || null,
    totalKm: r.totalKm ?? 0,
    totalCal: r.totalCal ?? 0,
    activities: r.activities ?? 0,
  }))
}

function scoreSql(metric: LeaderboardMetric) {
  return metric === 'calories'
    ? Prisma.sql`COALESCE(a.total_cal, 0)`
    : Prisma.sql`COALESCE(a.total_km, 0)`
}

/**
 * The board is public, so it only counts activities their owner made public, by
 * accounts in good standing. Filtered before ranking so removed accounts leave no gap.
 */
async function queryLeaderboardTop(
  metric: LeaderboardMetric,
  limit: number,
  start: Date,
  end: Date,
): Promise<ReturnType<typeof mapTopRows>> {
  const scoreExpr = scoreSql(metric)
  const topRows = await db.$queryRaw<RankedRow[]>(Prisma.sql`
    WITH aggregated AS (
      SELECT
        act.user_id,
        SUM(act.distance_km)::double precision AS total_km,
        SUM(act.calories)::double precision AS total_cal,
        COUNT(*)::int AS activities
      FROM public.activities act
      JOIN public.users owner ON owner.user_id = act.user_id
      WHERE act.is_public = true
        AND act.started_at >= ${start}
        AND act.started_at < ${end}
        AND owner.deleted_at IS NULL
        AND owner.status = 'ACTIVE'
      GROUP BY act.user_id
    ),
    ranked AS (
      SELECT
        a.user_id,
        a.total_km,
        a.total_cal,
        a.activities,
        ROW_NUMBER() OVER (ORDER BY ${scoreExpr} DESC, a.user_id ASC) AS rank
      FROM aggregated a
      WHERE ${scoreExpr} > 0
    )
    SELECT
      r.rank,
      r.user_id AS "userId",
      u.username,
      u.name,
      (
        SELECT d.file_url
        FROM public.documents d
        WHERE d.user_id = u.user_id
          AND d.deleted_at IS NULL
          AND d.category = 'PROFILE_PICTURE'
        ORDER BY d.created_at DESC
        LIMIT 1
      ) AS "profilePictureUrl",
      r.total_km AS "totalKm",
      r.total_cal AS "totalCal",
      r.activities AS activities
    FROM ranked r
    JOIN public.users u
      ON u.user_id = r.user_id
    WHERE u.deleted_at IS NULL
    ORDER BY r.rank ASC
    LIMIT ${limit};
  `)
  return mapTopRows(topRows)
}

async function queryLeaderboardViewer(
  metric: LeaderboardMetric,
  viewerUserId: string,
  start: Date,
  end: Date,
): Promise<LeaderboardViewerPayload> {
  const scoreExpr = scoreSql(metric)
  const viewerRows = await db.$queryRaw<RankedRow[]>(Prisma.sql`
    WITH aggregated AS (
      SELECT
        act.user_id,
        SUM(act.distance_km)::double precision AS total_km,
        SUM(act.calories)::double precision AS total_cal,
        COUNT(*)::int AS activities
      FROM public.activities act
      JOIN public.users owner ON owner.user_id = act.user_id
      WHERE act.is_public = true
        AND act.started_at >= ${start}
        AND act.started_at < ${end}
        AND owner.deleted_at IS NULL
        AND owner.status = 'ACTIVE'
      GROUP BY act.user_id
    ),
    ranked AS (
      SELECT
        a.user_id,
        a.total_km,
        a.total_cal,
        a.activities,
        ROW_NUMBER() OVER (ORDER BY ${scoreExpr} DESC, a.user_id ASC) AS rank
      FROM aggregated a
      WHERE ${scoreExpr} > 0
    )
    SELECT
      r.rank,
      u.user_id AS "userId",
      u.username,
      u.name,
      (
        SELECT d.file_url
        FROM public.documents d
        WHERE d.user_id = u.user_id
          AND d.deleted_at IS NULL
          AND d.category = 'PROFILE_PICTURE'
        ORDER BY d.created_at DESC
        LIMIT 1
      ) AS "profilePictureUrl",
      COALESCE(agg.total_km, 0)::double precision AS "totalKm",
      COALESCE(agg.total_cal, 0)::double precision AS "totalCal",
      COALESCE(agg.activities, 0)::int AS activities
    FROM public.users u
    LEFT JOIN aggregated agg ON agg.user_id = u.user_id
    LEFT JOIN ranked r ON r.user_id = u.user_id
    WHERE u.user_id = ${viewerUserId}
      AND u.deleted_at IS NULL
    LIMIT 1;
  `)

  const vr = viewerRows[0]
  return vr
    ? {
        rank: vr.rank != null ? Number(vr.rank) : null,
        userId: viewerUserId,
        username: vr.username ?? null,
        name: vr.name ?? null,
        profilePictureUrl: vr.profilePictureUrl?.trim() || null,
        totalKm: vr.totalKm ?? 0,
        totalCal: vr.totalCal ?? 0,
        activities: vr.activities ?? 0,
      }
    : {
        rank: null,
        userId: viewerUserId,
        username: null,
        name: null,
        profilePictureUrl: null,
        totalKm: 0,
        totalCal: 0,
        activities: 0,
      }
}

async function getLeaderboardTop(
  period: LeaderboardPeriod,
  metric: LeaderboardMetric,
  limit: number,
): Promise<{ payload: LeaderboardTopPayload; cache: 'HIT' | 'MISS' }> {
  const { start, end } = rangeForPeriod(period)
  const cacheKey = `${CACHE_PREFIX}leaderboard:top:${period}:${metric}:${limit}:${start.toISOString()}`
  const hit = await cacheGet<LeaderboardTopPayload>(cacheKey)
  if (hit != null) return { payload: hit, cache: 'HIT' }

  const payload: LeaderboardTopPayload = {
    period,
    metric,
    rangeStart: start.toISOString(),
    rangeEnd: end.toISOString(),
    top: await queryLeaderboardTop(metric, limit, start, end),
  }
  await cacheSet(cacheKey, payload, env.CACHE_LEADERBOARD_TTL_SEC)
  return { payload, cache: 'MISS' }
}

/** The board for someone without an account: the same ranking, with no "your place". */
export async function getPublicLeaderboard(
  period: LeaderboardPeriod,
  metric: LeaderboardMetric,
  limit: number,
): Promise<LeaderboardTopPayload> {
  const { payload } = await getLeaderboardTop(period, metric, limit)
  return payload
}

export async function getLeaderboard(
  period: LeaderboardPeriod,
  metric: LeaderboardMetric,
  limit: number,
  viewerUserId: string,
  viewerType: UserType,
): Promise<CachedResult<LeaderboardTopPayload & { viewer: LeaderboardViewerPayload }>> {
  if (viewerType !== 'ATHLETE' && viewerType !== 'TRAINER' && viewerType !== 'ADMIN' && viewerType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }

  const { start, end } = rangeForPeriod(period)
  const viewerCacheKey = `${CACHE_PREFIX}leaderboard:viewer:${period}:${metric}:${viewerUserId}:${start.toISOString()}`

  const [{ payload, cache: topCache }, viewerHit] = await Promise.all([
    getLeaderboardTop(period, metric, limit),
    cacheGet<LeaderboardViewerPayload>(viewerCacheKey),
  ])

  let viewer = viewerHit
  if (viewer == null) {
    viewer = await queryLeaderboardViewer(metric, viewerUserId, start, end)
    await cacheSet(viewerCacheKey, viewer, env.CACHE_LEADERBOARD_TTL_SEC)
  }

  return {
    data: { ...payload, viewer },
    cache: topCache === 'HIT' && viewerHit != null ? 'HIT' : 'MISS',
  }
}
