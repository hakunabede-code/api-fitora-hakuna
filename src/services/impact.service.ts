import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, readThroughCache } from '../helpers/cache.js'
import { localWeekStartDate } from '../helpers/appCalendar.js'

const IMPACT_WEEKS = 12
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const FOUR_WEEKS_MS = 4 * WEEK_MS
/** Changes slowly and is read by anyone on the landing page, so it can be a little stale. */
const COMMUNITY_STATS_TTL_SEC = 10 * 60

export type ImpactWeek = {
  /** Monday, YYYY-MM-DD, app time. */
  weekStart: string
  activeMembers: number
  km: number
  activities: number
  newMembers: number
  posts: number
}

export type ImpactReport = {
  weeks: ImpactWeek[]
  totals: {
    members: number
    activities: number
    km: number
    /** Members with at least one activity in the last 28 days. */
    activeMembers4w: number
    challengeParticipants: number
    proInterest: number
  }
  generatedAt: string
}

export type CommunityStats = { members: number; activities: number; km: number }

const MEMBER_TYPES = Prisma.sql`('ATHLETE', 'TRAINER')`

/** The last `count` Mondays (app time), oldest first, as YYYY-MM-DD. */
export function recentWeekKeys(count: number, now: Date = new Date()): string[] {
  const current = localWeekStartDate(now).getTime()
  return Array.from({ length: count }, (_, i) =>
    new Date(current - (count - 1 - i) * WEEK_MS).toISOString().slice(0, 10),
  )
}

type WeekRow = { week: string; activeMembers?: number; km?: number; activities?: number; n?: number }

/** One row per week key, with zeros where nothing happened. */
export function fillWeeks(
  keys: string[],
  activity: WeekRow[],
  members: WeekRow[],
  posts: WeekRow[],
): ImpactWeek[] {
  const byWeek = <T extends WeekRow>(rows: T[]) => new Map(rows.map((r) => [r.week, r]))
  const a = byWeek(activity)
  const m = byWeek(members)
  const p = byWeek(posts)
  return keys.map((weekStart) => ({
    weekStart,
    activeMembers: a.get(weekStart)?.activeMembers ?? 0,
    km: Math.round((a.get(weekStart)?.km ?? 0) * 10) / 10,
    activities: a.get(weekStart)?.activities ?? 0,
    newMembers: m.get(weekStart)?.n ?? 0,
    posts: p.get(weekStart)?.n ?? 0,
  }))
}

/** Timestamps are stored as UTC without a zone; this buckets them into local Monday-start weeks. */
const weekOf = (column: Prisma.Sql) =>
  Prisma.sql`to_char(date_trunc('week', (${column} AT TIME ZONE 'UTC') AT TIME ZONE ${env.APP_TIMEZONE}), 'YYYY-MM-DD')`

async function loadImpactReport(now: Date): Promise<ImpactReport> {
  const keys = recentWeekKeys(IMPACT_WEEKS, now)
  // A day early, so the oldest local Monday is inside the window whatever the offset.
  const since = new Date(new Date(`${keys[0]}T00:00:00Z`).getTime() - 24 * 60 * 60 * 1000)

  const [activity, members, posts, totals] = await Promise.all([
    db.$queryRaw<WeekRow[]>(Prisma.sql`
      SELECT ${weekOf(Prisma.sql`a.started_at`)} AS week,
             COUNT(DISTINCT a.user_id)::int AS "activeMembers",
             COALESCE(SUM(a.distance_km), 0)::double precision AS km,
             COUNT(*)::int AS activities
      FROM public.activities a
      JOIN public.users u ON u.user_id = a.user_id AND u.deleted_at IS NULL
      WHERE a.started_at >= ${since}
      GROUP BY 1
    `),
    db.$queryRaw<WeekRow[]>(Prisma.sql`
      SELECT ${weekOf(Prisma.sql`u.created_at`)} AS week, COUNT(*)::int AS n
      FROM public.users u
      WHERE u.created_at >= ${since} AND u.deleted_at IS NULL AND u.type::text IN ${MEMBER_TYPES}
      GROUP BY 1
    `),
    db.$queryRaw<WeekRow[]>(Prisma.sql`
      SELECT ${weekOf(Prisma.sql`p.created_at`)} AS week, COUNT(*)::int AS n
      FROM public.posts p
      WHERE p.created_at >= ${since}
      GROUP BY 1
    `),
    loadTotals(now),
  ])

  return {
    weeks: fillWeeks(keys, activity, members, posts),
    totals,
    generatedAt: now.toISOString(),
  }
}

async function loadTotals(now: Date): Promise<ImpactReport['totals']> {
  const [community, active, challengeParticipants, proInterest] = await Promise.all([
    loadCommunityStats(),
    db.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT COUNT(DISTINCT a.user_id)::int AS n
      FROM public.activities a
      JOIN public.users u ON u.user_id = a.user_id AND u.deleted_at IS NULL
      WHERE a.started_at >= ${new Date(now.getTime() - FOUR_WEEKS_MS)}
    `),
    db.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT COUNT(DISTINCT user_id)::int AS n FROM public.challenge_participants`),
    db.proInterest.count(),
  ])
  return {
    ...community,
    activeMembers4w: active[0]?.n ?? 0,
    challengeParticipants: challengeParticipants[0]?.n ?? 0,
    proInterest,
  }
}

/** Whole-community totals. Only sums, so no one's private activity can be picked out. */
async function loadCommunityStats(): Promise<CommunityStats> {
  const [members, sums] = await Promise.all([
    db.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT COUNT(*)::int AS n FROM public.users u
      WHERE u.deleted_at IS NULL AND u.status = 'ACTIVE' AND u.type::text IN ${MEMBER_TYPES}
    `),
    db.$queryRaw<{ activities: number; km: number }[]>(Prisma.sql`
      SELECT COUNT(*)::int AS activities, COALESCE(SUM(a.distance_km), 0)::double precision AS km
      FROM public.activities a
      JOIN public.users u ON u.user_id = a.user_id AND u.deleted_at IS NULL
    `),
  ])
  return {
    members: members[0]?.n ?? 0,
    activities: sums[0]?.activities ?? 0,
    km: Math.round((sums[0]?.km ?? 0) * 10) / 10,
  }
}

/** For the backoffice Impact charts: cached as long as the dashboard numbers. */
export async function getImpactReport(now: Date = new Date()): Promise<ImpactReport> {
  const { data } = await readThroughCache(`${CACHE_PREFIX}stats:impact`, env.CACHE_STATS_DASHBOARD_TTL_SEC, () =>
    loadImpactReport(now),
  )
  return data
}

/** For guests and the landing page. */
export async function getCommunityStats(): Promise<CommunityStats> {
  const { data } = await readThroughCache(`${CACHE_PREFIX}stats:community`, COMMUNITY_STATS_TTL_SEC, loadCommunityStats)
  return data
}
