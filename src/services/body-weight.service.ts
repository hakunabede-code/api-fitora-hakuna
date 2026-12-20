import { db } from '../repositories/base.repository.js'
import { localDate } from '../helpers/appCalendar.js'

/** Today's calendar date in app time, as the YYYY-MM-DD key the diaries use. */
export function todayLogDate(now: Date = new Date()): string {
  return localDate(now).toISOString().slice(0, 10)
}

/** One weigh-in per day: saving twice on the same day keeps the later value. */
export async function logBodyWeight(
  userId: string,
  weightKg: number,
  logDate: string = todayLogDate(),
): Promise<void> {
  await db.bodyWeightLog.upsert({
    where: { userId_logDate: { userId, logDate } },
    create: { userId, logDate, weightKg },
    update: { weightKg },
  })
}

export type BodyWeightHistory = {
  heightM: number | null
  entries: { logDate: string; weightKg: number }[]
}

/** Weigh-ins from the last `days` days, oldest first, plus the height the chart needs for BMI. */
export async function getBodyWeightHistory(
  userId: string,
  days: number,
  now: Date = new Date(),
): Promise<BodyWeightHistory> {
  const from = localDate(now)
  from.setUTCDate(from.getUTCDate() - (days - 1))
  const fromKey = from.toISOString().slice(0, 10)

  const [rows, profile] = await Promise.all([
    db.bodyWeightLog.findMany({
      where: { userId, logDate: { gte: fromKey } },
      orderBy: { logDate: 'asc' },
      select: { logDate: true, weightKg: true },
    }),
    db.profile.findUnique({ where: { userId }, select: { bodyHeightM: true } }),
  ])

  return {
    heightM: profile?.bodyHeightM != null ? Number(profile.bodyHeightM) : null,
    entries: rows.map((r) => ({ logDate: r.logDate, weightKg: Number(r.weightKg) })),
  }
}
