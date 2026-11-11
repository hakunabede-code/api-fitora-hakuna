import type { UserType, WeeklyStats } from '@prisma/client'
import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import {
  CACHE_PREFIX,
  cacheDel,
  cacheGet,
  cacheSet,
  type CachedResult,
} from '../helpers/cache.js'
import { localWeekStartDate, weekRange } from '../helpers/appCalendar.js'

type WeeklyStatsCachePayload = { row: WeeklyStats | null }

/** Totals for the activities that started in the local week beginning on `weekStart` (a Monday). */
async function sumWeek(userId: string, weekStart: Date) {
  const { start, end } = weekRange(weekStart)
  const agg = await db.activity.aggregate({
    where: { userId, startedAt: { gte: start, lt: end } },
    _sum: { distance: true, calories: true, duration: true },
    _count: true,
  })
  return {
    totalKm: agg._sum.distance ?? 0,
    totalCal: agg._sum.calories ?? 0,
    totalTime: agg._sum.duration ?? 0,
    activities: agg._count,
  }
}

export async function getMyWeeklyStats(
  userId: string,
  userType: UserType,
  weekStart?: string,
): Promise<CachedResult<WeeklyStats | null>> {
  if (userType !== 'ATHLETE' && userType !== 'TRAINER' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const start = weekStart ? new Date(`${weekStart}T00:00:00.000Z`) : localWeekStartDate(new Date())
  const weekKey = start.toISOString().slice(0, 10)
  const cacheKey = `${CACHE_PREFIX}weekly-stats:${userId}:${weekKey}`
  const hit = await cacheGet<WeeklyStatsCachePayload>(cacheKey)
  if (hit != null && 'row' in hit) {
    return { data: hit.row, cache: 'HIT' }
  }

  // Summed from the activities rather than read back: a stored row can be stale,
  // and rows written before weeks followed the app's time zone used UTC weeks.
  const totals = await sumWeek(userId, start)
  const row =
    totals.activities > 0
      ? await db.weeklyStats.upsert({
          where: { userId_weekStart: { userId, weekStart: start } },
          create: { userId, weekStart: start, ...totals },
          update: totals,
        })
      : null
  await cacheSet(cacheKey, { row } satisfies WeeklyStatsCachePayload, env.CACHE_WEEKLY_STATS_TTL_SEC)
  return { data: row, cache: 'MISS' }
}

export async function getWeeklyStatsHistory(userId: string, userType: UserType, weeks: number) {
  if (userType !== 'ATHLETE' && userType !== 'TRAINER' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const n = Math.min(Math.max(weeks, 1), 52)
  const currentWeekStart = localWeekStartDate(new Date())
  const weekStarts: Date[] = []
  for (let w = n - 1; w >= 0; w--) {
    const ws = new Date(currentWeekStart)
    ws.setUTCDate(ws.getUTCDate() - w * 7)
    weekStarts.push(ws)
  }

  const minWeekStart = weekRange(weekStarts[0]!).start
  const maxWeekEnd = weekRange(weekStarts[weekStarts.length - 1]!).end

  type AggregateRow = {
    weekStart: Date
    totalKm: number
    totalCal: number
    totalTime: number
    activities: bigint
  }
  // `started_at` holds UTC without a zone: read it as UTC, then as local wall time.
  const aggregateRows = await db.$queryRaw<AggregateRow[]>(Prisma.sql`
    SELECT
      date_trunc('week', (a.started_at AT TIME ZONE 'UTC') AT TIME ZONE ${env.APP_TIMEZONE})::date AS "weekStart",
      COALESCE(SUM(a.distance_km), 0)::double precision AS "totalKm",
      COALESCE(SUM(a.calories), 0)::double precision AS "totalCal",
      COALESCE(SUM(a.duration_sec), 0)::double precision AS "totalTime",
      COUNT(*)::bigint AS "activities"
    FROM public.activities a
    WHERE a.user_id = ${userId}::uuid
      AND a.started_at >= ${minWeekStart}
      AND a.started_at < ${maxWeekEnd}
    GROUP BY 1
  `)
  const aggregateByWeek = new Map(
    aggregateRows.map((row) => [row.weekStart.toISOString().slice(0, 10), row]),
  )

  const out: {
    weekStart: string
    totalKm: number
    totalCal: number
    totalTime: number
    activities: number
  }[] = []

  for (const ws of weekStarts) {
    const weekKey = ws.toISOString().slice(0, 10)
    const aggregate = aggregateByWeek.get(weekKey)
    out.push({
      weekStart: weekKey,
      totalKm: aggregate?.totalKm ?? 0,
      totalCal: aggregate?.totalCal ?? 0,
      totalTime: aggregate?.totalTime ?? 0,
      activities: aggregate ? Number(aggregate.activities) : 0,
    })
  }
  return out
}

/** `weekStart` is the local Monday (a calendar date), from `localWeekStartDate`. */
export async function upsertWeeklyStatsFromActivities(userId: string, weekStart: Date) {
  const { totalKm, totalCal, totalTime, activities } = await sumWeek(userId, weekStart)

  const row = await db.weeklyStats.upsert({
    where: {
      userId_weekStart: { userId, weekStart },
    },
    create: {
      userId,
      weekStart,
      totalKm,
      totalCal,
      totalTime,
      activities,
    },
    update: {
      totalKm,
      totalCal,
      totalTime,
      activities,
    },
  })
  const weekKey = weekStart.toISOString().slice(0, 10)
  await cacheDel(`${CACHE_PREFIX}weekly-stats:${userId}:${weekKey}`)
  return row
}
