import type { UserType, WeeklyStats } from '@prisma/client'
import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, getCached, setCached } from '../helpers/cache.js'
import logger from '../config/logger.js'
import { redis } from '../config/redis.js'

function startOfWeekUTC(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = x.getUTCDay()
  const diff = (day + 6) % 7
  x.setUTCDate(x.getUTCDate() - diff)
  return x
}

type WeeklyStatsCachePayload = { row: WeeklyStats | null }

export async function getMyWeeklyStats(userId: string, userType: UserType, weekStart?: string) {
  if (userType !== 'ATHLETE' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const start = weekStart ? new Date(`${weekStart}T00:00:00.000Z`) : startOfWeekUTC(new Date())
  const weekKey = start.toISOString().slice(0, 10)
  const cacheKey = `${CACHE_PREFIX}weekly-stats:${userId}:${weekKey}`
  try {
    const hit = await getCached<WeeklyStatsCachePayload>(cacheKey)
    if (hit != null && 'row' in hit) return hit.row
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis weekly-stats cache get failed (fail-open)')
  }

  const row = await db.weeklyStats.findUnique({
    where: {
      userId_weekStart: { userId, weekStart: start },
    },
  })
  try {
    await setCached(cacheKey, { row } satisfies WeeklyStatsCachePayload, env.CACHE_WEEKLY_STATS_TTL_SEC)
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis weekly-stats cache set failed')
  }
  return row
}

export async function getWeeklyStatsHistory(userId: string, userType: UserType, weeks: number) {
  if (userType !== 'ATHLETE' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const n = Math.min(Math.max(weeks, 1), 52)
  const now = new Date()
  const currentWeekStart = startOfWeekUTC(now)
  const weekStarts: Date[] = []
  for (let w = n - 1; w >= 0; w--) {
    const ws = new Date(currentWeekStart)
    ws.setUTCDate(ws.getUTCDate() - w * 7)
    weekStarts.push(ws)
  }

  const existingRows = await db.weeklyStats.findMany({
    where: {
      userId,
      weekStart: { in: weekStarts },
    },
  })
  const existingByWeek = new Map(
    existingRows.map((row) => [row.weekStart.toISOString().slice(0, 10), row]),
  )

  const minWeekStart = weekStarts[0]!
  const maxWeekEnd = new Date(weekStarts[weekStarts.length - 1]!)
  maxWeekEnd.setUTCDate(maxWeekEnd.getUTCDate() + 7)

  type AggregateRow = {
    weekStart: Date
    totalKm: number
    totalCal: number
    totalTime: number
    activities: bigint
  }
  const aggregateRows = await db.$queryRaw<AggregateRow[]>(Prisma.sql`
    SELECT
      date_trunc('week', a.started_at AT TIME ZONE 'UTC')::timestamp AS "weekStart",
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
    const existing = existingByWeek.get(weekKey)
    if (existing) {
      out.push({
        weekStart: weekKey,
        totalKm: existing.totalKm,
        totalCal: existing.totalCal,
        totalTime: existing.totalTime,
        activities: existing.activities,
      })
      continue
    }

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

export async function upsertWeeklyStatsFromActivities(userId: string, weekStart: Date) {
  const weekEnd = new Date(weekStart)
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 7)

  const acts = await db.activity.findMany({
    where: {
      userId,
      startedAt: { gte: weekStart, lt: weekEnd },
    },
  })

  const totalKm = acts.reduce((s, a) => s + a.distance, 0)
  const totalCal = acts.reduce((s, a) => s + a.calories, 0)
  const totalTime = acts.reduce((s, a) => s + a.duration, 0)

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
      activities: acts.length,
    },
    update: {
      totalKm,
      totalCal,
      totalTime,
      activities: acts.length,
    },
  })
  const weekKey = weekStart.toISOString().slice(0, 10)
  try {
    await redis.del(`${CACHE_PREFIX}weekly-stats:${userId}:${weekKey}`)
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis weekly-stats cache del failed')
  }
  return row
}
