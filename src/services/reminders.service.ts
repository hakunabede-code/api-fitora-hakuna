import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { localDate } from '../helpers/appCalendar.js'
import { resolvePublicWebBaseForEmailLinks } from '../helpers/frontendOrigin.js'
import logger from '../config/logger.js'
import { claimOnce } from '../redis/claimOnce.js'
import { sendWebPushToUser } from './push/push.service.js'

const DAY_MS = 24 * 60 * 60 * 1000
/** Days without an activity that earn a nudge. After two weeks we leave people alone. */
export const REMINDER_DAYS = [3, 7, 14] as const
const BATCH = 10

/** Whole calendar days (app time) from `last` to `now`. */
export function daysSince(last: Date, now: Date): number {
  return Math.round((localDate(now).getTime() - localDate(last).getTime()) / DAY_MS)
}

export function isReminderDay(last: Date, now: Date): boolean {
  return (REMINDER_DAYS as readonly number[]).includes(daysSince(last, now))
}

/**
 * The daily nudge, by push only. Goes to members who turned reminders on, have a device
 * registered, and have been quiet for exactly 3, 7 or 14 days (counted from sign-up when they
 * have never logged anything). Runs once per calendar day: a retried call finds the day taken.
 */
export async function sendActivityReminders(now: Date = new Date()): Promise<{ due: number; sent: number }> {
  const today = localDate(now).toISOString().slice(0, 10)
  if (!(await claimOnce(`reminders:${today}`, 2 * 24 * 60 * 60))) {
    logger.info({ today }, 'Activity reminders already handled today')
    return { due: 0, sent: 0 }
  }
  const rows = await db.$queryRaw<{ userId: string; last: Date }[]>(Prisma.sql`
    SELECT u.user_id AS "userId", COALESCE(MAX(a.started_at), u.created_at) AS last
    FROM public.users u
    JOIN public.user_notification_preferences p ON p.user_id = u.user_id AND p.notify_reminders = true
    LEFT JOIN public.activities a ON a.user_id = u.user_id
    WHERE u.deleted_at IS NULL AND u.status = 'ACTIVE' AND u.type::text IN ('ATHLETE', 'TRAINER')
      AND EXISTS (SELECT 1 FROM public.push_subscriptions s WHERE s.user_id = u.user_id)
    GROUP BY u.user_id, u.created_at
  `)
  const due = rows.filter((r) => isReminderDay(r.last, now))
  const url = `${resolvePublicWebBaseForEmailLinks()}/tracking`
  let sent = 0
  for (let i = 0; i < due.length; i += BATCH) {
    const results = await Promise.allSettled(
      due.slice(i, i + BATCH).map((r) =>
        sendWebPushToUser(r.userId, {
          title: 'Time to move?',
          body: `It's been ${daysSince(r.last, now)} days since your last activity. Even a short walk counts.`,
          url,
          icon: '/fitora-icon-nobg.png',
        }),
      ),
    )
    sent += results.filter((r) => r.status === 'fulfilled' && r.value.sent > 0).length
  }
  logger.info({ due: due.length, sent }, 'Activity reminders sent')
  return { due: due.length, sent }
}
