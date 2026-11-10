import { env } from '../config/env.js'

/**
 * Weeks and months as the people using the app live them, in `APP_TIMEZONE`
 * (Malaysia by default), not in UTC. Counted in UTC, a run at 7am on a Monday in
 * Kuala Lumpur (still Sunday in UTC) landed in the previous week, and the weekly
 * board started over at 8am on Mondays.
 *
 * Calendar dates are `Date`s at 00:00 UTC, the way `@db.Date` columns such as
 * `weekly_stats.week_start` hold them. Ranges are real instants to compare
 * `started_at` with.
 */

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timeZone, f)
  }
  return f
}

/** How far `timeZone` is ahead of UTC at `instant`, in milliseconds. */
export function zoneOffsetMs(instant: Date, timeZone: string = env.APP_TIMEZONE): number {
  const parts = formatterFor(timeZone).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value)
  const wallClockAsUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
  const wholeSeconds = Math.floor(instant.getTime() / 1000) * 1000
  return wallClockAsUtc - wholeSeconds
}

/** The calendar date `instant` falls on in `timeZone`. */
export function localDate(instant: Date, timeZone: string = env.APP_TIMEZONE): Date {
  const wallClock = new Date(instant.getTime() + zoneOffsetMs(instant, timeZone))
  return new Date(Date.UTC(wallClock.getUTCFullYear(), wallClock.getUTCMonth(), wallClock.getUTCDate()))
}

/** The Monday of the week `instant` falls in, in `timeZone`. */
export function localWeekStartDate(instant: Date, timeZone: string = env.APP_TIMEZONE): Date {
  const date = localDate(instant, timeZone)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date
}

/** The instant the calendar date `date` begins in `timeZone`. */
export function localMidnight(date: Date, timeZone: string = env.APP_TIMEZONE): Date {
  // Guess with the offset at UTC midnight, then correct for a change (DST) in between.
  const guess = date.getTime() - zoneOffsetMs(date, timeZone)
  return new Date(date.getTime() - zoneOffsetMs(new Date(guess), timeZone))
}

/** From local Monday 00:00 to the next one: the instants a week's activities start between. */
export function weekRange(weekStartDate: Date, timeZone: string = env.APP_TIMEZONE): { start: Date; end: Date } {
  const next = new Date(weekStartDate)
  next.setUTCDate(next.getUTCDate() + 7)
  return { start: localMidnight(weekStartDate, timeZone), end: localMidnight(next, timeZone) }
}

/** From the local 1st of `instant`'s month to the next 1st. */
export function monthRange(instant: Date, timeZone: string = env.APP_TIMEZONE): { start: Date; end: Date } {
  const date = localDate(instant, timeZone)
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))
  return { start: localMidnight(first, timeZone), end: localMidnight(next, timeZone) }
}
