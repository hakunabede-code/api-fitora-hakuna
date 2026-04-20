import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'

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

export async function getLeaderboard(
  period: LeaderboardPeriod,
  metric: LeaderboardMetric,
  limit: number,
  viewerUserId: string,
  viewerType: UserType,
) {
  if (viewerType !== 'ATHLETE' && viewerType !== 'ADMIN' && viewerType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }

  const { start, end } = rangeForPeriod(period)
  const rows = await db.activity.groupBy({
    by: ['userId'],
    where: {
      startedAt: { gte: start, lt: end },
    },
    _sum: {
      distance: true,
      calories: true,
    },
  })

  const scored = rows
    .map((r) => {
      const totalKm = r._sum.distance ?? 0
      const totalCal = r._sum.calories ?? 0
      const score = metric === 'calories' ? totalCal : totalKm
      return { userId: r.userId, totalKm, totalCal, score }
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)

  const ranked = scored.map((r, idx) => ({ ...r, rank: idx + 1 }))
  const userIds = [...new Set([...ranked.slice(0, limit).map((r) => r.userId), viewerUserId])]
  const users = await db.user.findMany({
    where: { userId: { in: userIds } },
    select: { userId: true, name: true },
  })
  const nameById = new Map(users.map((u) => [u.userId, u.name]))

  const topOut = ranked.slice(0, limit).map((r) => ({
    rank: r.rank,
    userId: r.userId,
    name: nameById.get(r.userId) ?? null,
    totalKm: r.totalKm,
    totalCal: r.totalCal,
  }))

  const viewerRow = ranked.find((r) => r.userId === viewerUserId)
  const viewerEntry = viewerRow
    ? {
        rank: viewerRow.rank,
        userId: viewerUserId,
        name: nameById.get(viewerUserId) ?? null,
        totalKm: viewerRow.totalKm,
        totalCal: viewerRow.totalCal,
      }
    : {
        rank: ranked.length + 1,
        userId: viewerUserId,
        name: nameById.get(viewerUserId) ?? null,
        totalKm: 0,
        totalCal: 0,
      }

  return {
    period,
    metric,
    rangeStart: start.toISOString(),
    rangeEnd: end.toISOString(),
    top: topOut,
    viewer: viewerEntry,
  }
}
