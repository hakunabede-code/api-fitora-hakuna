import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'

function startOfWeekUTC(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = x.getUTCDay()
  const diff = (day + 6) % 7
  x.setUTCDate(x.getUTCDate() - diff)
  return x
}

export async function getMyWeeklyStats(userId: string, userType: UserType, weekStart?: string) {
  if (userType !== 'ATHLETE' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const start = weekStart ? new Date(`${weekStart}T00:00:00.000Z`) : startOfWeekUTC(new Date())
  const row = await db.weeklyStats.findUnique({
    where: {
      userId_weekStart: { userId, weekStart: start },
    },
  })
  return row
}

export async function getWeeklyStatsHistory(userId: string, userType: UserType, weeks: number) {
  if (userType !== 'ATHLETE' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const n = Math.min(Math.max(weeks, 1), 52)
  const now = new Date()
  const currentWeekStart = startOfWeekUTC(now)
  const out: {
    weekStart: string
    totalKm: number
    totalCal: number
    totalTime: number
    activities: number
  }[] = []

  for (let w = n - 1; w >= 0; w--) {
    const ws = new Date(currentWeekStart)
    ws.setUTCDate(ws.getUTCDate() - w * 7)
    const weekEnd = new Date(ws)
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 7)

    const row = await db.weeklyStats.findUnique({
      where: {
        userId_weekStart: { userId, weekStart: ws },
      },
    })
    if (row) {
      out.push({
        weekStart: ws.toISOString().slice(0, 10),
        totalKm: row.totalKm,
        totalCal: row.totalCal,
        totalTime: row.totalTime,
        activities: row.activities,
      })
      continue
    }
    const acts = await db.activity.findMany({
      where: {
        userId,
        startedAt: { gte: ws, lt: weekEnd },
      },
    })
    const totalKm = acts.reduce((s, a) => s + a.distance, 0)
    const totalCal = acts.reduce((s, a) => s + a.calories, 0)
    const totalTime = acts.reduce((s, a) => s + a.duration, 0)
    out.push({
      weekStart: ws.toISOString().slice(0, 10),
      totalKm,
      totalCal,
      totalTime,
      activities: acts.length,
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

  return db.weeklyStats.upsert({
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
}
