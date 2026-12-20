import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { localWeekStartDate, weekRange } from '../helpers/appCalendar.js'
import { actorDisplayLabel, emitNotification } from './notifications.service.js'

/** Only the closest few hear about it: one long ride should not message half the board. */
const MAX_NOTIFIED = 3

export type WeekTotal = { userId: string; km: number }

const round1 = (km: number) => Math.round(km * 10) / 10

/**
 * Who `userId` has just gone past on this week's distance board: ahead of their total before
 * this activity, behind it now. Closest first. People already behind, or still ahead, are not told.
 */
export function overtakenBy(userId: string, addedKm: number, totals: WeekTotal[]): WeekTotal[] {
  const now = totals.find((t) => t.userId === userId)?.km ?? 0
  const before = now - addedKm
  return totals
    .filter((t) => t.userId !== userId && t.km > 0 && t.km < now && t.km >= before)
    .sort((a, b) => b.km - a.km)
    .slice(0, MAX_NOTIFIED)
}

/**
 * Tells members someone passed them this week. Counts what the public board counts: public
 * activities by active accounts. Each pair hears about it once a week, however often they swap.
 */
export async function notifyOvertaken(
  userId: string,
  activity: { distance: number; isPublic: boolean; startedAt: Date },
  now: Date = new Date(),
): Promise<number> {
  const { start, end } = weekRange(localWeekStartDate(now))
  if (!activity.isPublic || activity.startedAt < start || activity.startedAt >= end) return 0

  const totals = await db.$queryRaw<WeekTotal[]>(Prisma.sql`
    SELECT act.user_id AS "userId", SUM(act.distance_km)::double precision AS km
    FROM public.activities act
    JOIN public.users u ON u.user_id = act.user_id AND u.deleted_at IS NULL AND u.status = 'ACTIVE'
    WHERE act.is_public = true AND act.started_at >= ${start} AND act.started_at < ${end}
    GROUP BY act.user_id
  `)
  const passed = overtakenBy(userId, activity.distance, totals)
  if (passed.length === 0) return 0

  const [actor, told] = await Promise.all([
    db.user.findUnique({ where: { userId }, select: { username: true, name: true } }),
    db.notification.findMany({
      where: {
        type: 'LEADERBOARD',
        actorUserId: userId,
        userId: { in: passed.map((p) => p.userId) },
        createdAt: { gte: start },
      },
      select: { userId: true },
    }),
  ])
  const alreadyTold = new Set(told.map((t) => t.userId))
  const mine = round1(totals.find((t) => t.userId === userId)?.km ?? 0)
  const fresh = passed.filter((p) => !alreadyTold.has(p.userId))
  await Promise.all(
    fresh.map((p) =>
      emitNotification({
        recipientUserId: p.userId,
        actorUserId: userId,
        type: 'LEADERBOARD',
        title: `${actorDisplayLabel(actor ?? {})} passed you on the leaderboard`,
        body: `${mine} km to your ${round1(p.km)} km this week.`,
      }),
    ),
  )
  return fresh.length
}
