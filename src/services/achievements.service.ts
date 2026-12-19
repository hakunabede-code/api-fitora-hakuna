import { db } from '../repositories/base.repository.js'
import { localWeekStartDate } from '../helpers/appCalendar.js'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000
/** Two years of activities is plenty for streaks and badges, and bounds the query. */
const LOOKBACK_MS = 2 * 365 * 24 * 60 * 60 * 1000

export type BadgeId =
  | 'first_activity'
  | 'activities_10'
  | 'activities_50'
  | 'distance_50km'
  | 'distance_100km'
  | 'run_5k'
  | 'run_10k'
  | 'streak_4_weeks'

export type Badge = { id: BadgeId; earned: boolean; progress: number; target: number }

export type Achievements = {
  weeklyStreak: { current: number; best: number }
  totals: { activities: number; distanceKm: number }
  badges: Badge[]
}

/**
 * Weeks in a row with at least one activity. The current streak still counts while
 * this week is empty, so it only breaks once a whole week passes with nothing logged.
 */
export function weeklyStreaks(weekStarts: Date[], currentWeekStart: Date): { current: number; best: number } {
  const active = new Set(weekStarts.map((d) => d.getTime()))
  if (active.size === 0) return { current: 0, best: 0 }

  let cursor = currentWeekStart.getTime()
  if (!active.has(cursor)) cursor -= WEEK_MS
  let current = 0
  while (active.has(cursor)) {
    current += 1
    cursor -= WEEK_MS
  }

  let best = 0
  let run = 0
  let previous: number | null = null
  for (const week of [...active].sort((a, b) => a - b)) {
    // Weeks start on local midnight, so a DST shift can move the gap by an hour.
    const follows = previous !== null && Math.abs(week - previous - WEEK_MS) < 2 * 60 * 60 * 1000
    run = follows ? run + 1 : 1
    best = Math.max(best, run)
    previous = week
  }
  return { current, best: Math.max(best, current) }
}

export function buildBadges(input: {
  activityCount: number
  distanceKm: number
  longestRunKm: number
  bestStreak: number
}): Badge[] {
  const badge = (id: BadgeId, progress: number, target: number): Badge => ({
    id,
    earned: progress >= target,
    progress: Math.min(progress, target),
    target,
  })
  const km = Math.round(input.distanceKm * 10) / 10
  const run = Math.round(input.longestRunKm * 10) / 10
  return [
    badge('first_activity', input.activityCount, 1),
    badge('activities_10', input.activityCount, 10),
    badge('activities_50', input.activityCount, 50),
    badge('distance_50km', km, 50),
    badge('distance_100km', km, 100),
    badge('run_5k', run, 5),
    badge('run_10k', run, 10),
    badge('streak_4_weeks', input.bestStreak, 4),
  ]
}

/**
 * Badges and the weekly streak, worked out from activities on every read so nothing
 * extra is stored. `publicOnly` is for other people's profiles: private activities stay private.
 */
export async function getAchievements(
  userId: string,
  opts: { publicOnly?: boolean; now?: Date } = {},
): Promise<Achievements> {
  const now = opts.now ?? new Date()
  const where = {
    userId,
    startedAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
    ...(opts.publicOnly ? { isPublic: true } : {}),
  }

  const rows = await db.activity.findMany({
    where,
    select: { startedAt: true, distance: true, type: true },
  })

  let distanceKm = 0
  let longestRunKm = 0
  for (const row of rows) {
    distanceKm += row.distance
    if (row.type === 'RUNNING') longestRunKm = Math.max(longestRunKm, row.distance)
  }

  const weeklyStreak = weeklyStreaks(
    rows.map((r) => localWeekStartDate(r.startedAt)),
    localWeekStartDate(now),
  )

  return {
    weeklyStreak,
    totals: { activities: rows.length, distanceKm: Math.round(distanceKm * 10) / 10 },
    badges: buildBadges({
      activityCount: rows.length,
      distanceKm,
      longestRunKm,
      bestStreak: weeklyStreak.best,
    }),
  }
}
