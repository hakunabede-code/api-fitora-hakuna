import { Prisma, type Challenge, type ChallengeMetric } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, cacheDel, cacheGet, cacheSet } from '../helpers/cache.js'
import type { CreateChallengeBody, UpdateChallengeBody } from '../validations/challenges.validation.js'

/** Ended challenges stay on the list this long, so people can see how it finished. */
const RECENTLY_ENDED_MS = 30 * 24 * 60 * 60 * 1000
const LIST_LIMIT = 20
const LIST_TOP_CONTRIBUTORS = 3
const DETAIL_TOP_CONTRIBUTORS = 10

export type ChallengeStatus = 'upcoming' | 'active' | 'ended'

export function challengeStatus(c: { startsAt: Date; endsAt: Date }, now: Date = new Date()): ChallengeStatus {
  if (now < c.startsAt) return 'upcoming'
  if (now >= c.endsAt) return 'ended'
  return 'active'
}

export type ContributionRow = {
  userId: string
  username: string | null
  name: string | null
  profilePictureUrl: string | null
  km: number
  activities: number
  calories: number
}

export type Contributor = {
  rank: number
  userId: string
  username: string | null
  name: string | null
  profilePictureUrl: string | null
  value: number
}

export type ChallengeProgress = {
  participantCount: number
  total: number
  /** Every participant, best first; people with nothing logged yet come last. */
  contributors: Contributor[]
}

export function scoreFor(metric: ChallengeMetric, row: Pick<ContributionRow, 'km' | 'activities' | 'calories'>): number {
  if (metric === 'ACTIVITIES') return row.activities
  if (metric === 'CALORIES') return Math.round(row.calories)
  return Math.round(row.km * 10) / 10
}

export function summarizeProgress(metric: ChallengeMetric, rows: ContributionRow[]): ChallengeProgress {
  const scored = rows
    .map((r) => ({ ...r, value: scoreFor(metric, r) }))
    .sort((a, b) => b.value - a.value || (a.username ?? '').localeCompare(b.username ?? ''))
  const total = scored.reduce((sum, r) => sum + r.value, 0)
  return {
    participantCount: scored.length,
    total: metric === 'DISTANCE' ? Math.round(total * 10) / 10 : total,
    contributors: scored.map((r, i) => ({
      rank: i + 1,
      userId: r.userId,
      username: r.username,
      name: r.name,
      profilePictureUrl: r.profilePictureUrl?.trim() || null,
      value: r.value,
    })),
  }
}

/**
 * What each participant has done inside the challenge window and sports. Like the
 * leaderboard, only public activities by accounts in good standing count, so a
 * private run never shows up on a shared board.
 */
async function queryContributions(challenge: Challenge): Promise<ContributionRow[]> {
  // The app shows walks and hikes as one sport, so a walking challenge counts both.
  const types: string[] = challenge.activityTypes.includes('WALKING')
    ? [...new Set([...challenge.activityTypes, 'HIKING'])]
    : challenge.activityTypes
  const typeFilter = types.length
    ? Prisma.sql`AND act.type::text IN (${Prisma.join(types)})`
    : Prisma.empty
  return db.$queryRaw<ContributionRow[]>(Prisma.sql`
    SELECT
      cp.user_id AS "userId",
      u.username,
      u.name,
      (
        SELECT d.file_url
        FROM public.documents d
        WHERE d.user_id = u.user_id
          AND d.deleted_at IS NULL
          AND d.category = 'PROFILE_PICTURE'
        ORDER BY d.created_at DESC
        LIMIT 1
      ) AS "profilePictureUrl",
      COALESCE(SUM(act.distance_km), 0)::double precision AS km,
      COUNT(act.id)::int AS activities,
      COALESCE(SUM(act.calories), 0)::double precision AS calories
    FROM public.challenge_participants cp
    JOIN public.users u
      ON u.user_id = cp.user_id
      AND u.deleted_at IS NULL
      AND u.status = 'ACTIVE'
    LEFT JOIN public.activities act
      ON act.user_id = cp.user_id
      AND act.is_public = true
      AND act.started_at >= ${challenge.startsAt}
      AND act.started_at < ${challenge.endsAt}
      ${typeFilter}
    WHERE cp.challenge_id = ${challenge.id}
    GROUP BY cp.user_id, u.user_id, u.username, u.name
  `)
}

const progressCacheKey = (challengeId: string) => `${CACHE_PREFIX}challenges:progress:${challengeId}`

async function getProgress(challenge: Challenge): Promise<ChallengeProgress> {
  const key = progressCacheKey(challenge.id)
  const hit = await cacheGet<ChallengeProgress>(key)
  if (hit) return hit
  const progress = summarizeProgress(challenge.metric, await queryContributions(challenge))
  await cacheSet(key, progress, env.CACHE_LEADERBOARD_TTL_SEC)
  return progress
}

export type ChallengeDto = {
  id: string
  title: string
  description: string | null
  metric: ChallengeMetric
  target: number
  activityTypes: string[]
  startsAt: string
  endsAt: string
  isActive: boolean
  status: ChallengeStatus
  participantCount: number
  total: number
  /** 0–100. */
  progressPct: number
  completed: boolean
  topContributors: Contributor[]
  /** Null for guests. */
  viewer: { joined: boolean; value: number; rank: number | null } | null
}

export function toChallengeDto(
  challenge: Challenge,
  progress: ChallengeProgress,
  opts: { viewerUserId?: string; topLimit: number; now?: Date },
): ChallengeDto {
  const mine = opts.viewerUserId ? progress.contributors.find((c) => c.userId === opts.viewerUserId) : undefined
  return {
    id: challenge.id,
    title: challenge.title,
    description: challenge.description,
    metric: challenge.metric,
    target: challenge.target,
    activityTypes: challenge.activityTypes,
    startsAt: challenge.startsAt.toISOString(),
    endsAt: challenge.endsAt.toISOString(),
    isActive: challenge.isActive,
    status: challengeStatus(challenge, opts.now),
    participantCount: progress.participantCount,
    total: progress.total,
    progressPct: Math.min(100, Math.round((progress.total / challenge.target) * 1000) / 10),
    completed: progress.total >= challenge.target,
    topContributors: progress.contributors.filter((c) => c.value > 0).slice(0, opts.topLimit),
    viewer: opts.viewerUserId
      ? { joined: !!mine, value: mine?.value ?? 0, rank: mine && mine.value > 0 ? mine.rank : null }
      : null,
  }
}

const STATUS_ORDER: Record<ChallengeStatus, number> = { active: 0, upcoming: 1, ended: 2 }

/** Running challenges first (ending soonest), then upcoming, then the most recently ended. */
export function sortForList(items: ChallengeDto[]): ChallengeDto[] {
  return [...items].sort((a, b) => {
    const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
    if (byStatus !== 0) return byStatus
    if (a.status === 'ended') return b.endsAt.localeCompare(a.endsAt)
    if (a.status === 'upcoming') return a.startsAt.localeCompare(b.startsAt)
    return a.endsAt.localeCompare(b.endsAt)
  })
}

export async function listChallenges(viewerUserId?: string, now: Date = new Date()): Promise<ChallengeDto[]> {
  const rows = await db.challenge.findMany({
    where: { isActive: true, endsAt: { gte: new Date(now.getTime() - RECENTLY_ENDED_MS) } },
    orderBy: { endsAt: 'asc' },
    take: LIST_LIMIT,
  })
  const items = await Promise.all(
    rows.map(async (row) => toChallengeDto(row, await getProgress(row), { viewerUserId, topLimit: LIST_TOP_CONTRIBUTORS, now })),
  )
  return sortForList(items)
}

async function findVisibleChallenge(id: string): Promise<Challenge> {
  const challenge = await db.challenge.findFirst({ where: { id, isActive: true } })
  if (!challenge) throw new AppError('Challenge not found', 404, 'CHALLENGE_NOT_FOUND_404')
  return challenge
}

export async function getChallenge(id: string, viewerUserId?: string): Promise<ChallengeDto> {
  const challenge = await findVisibleChallenge(id)
  return toChallengeDto(challenge, await getProgress(challenge), { viewerUserId, topLimit: DETAIL_TOP_CONTRIBUTORS })
}

export async function joinChallenge(id: string, userId: string): Promise<ChallengeDto> {
  const challenge = await findVisibleChallenge(id)
  if (challengeStatus(challenge) === 'ended') {
    throw new AppError('This challenge has ended', 409, 'CHALLENGE_ENDED_409')
  }
  await db.challengeParticipant.createMany({ data: [{ challengeId: id, userId }], skipDuplicates: true })
  await cacheDel(progressCacheKey(id))
  return getChallenge(id, userId)
}

export async function leaveChallenge(id: string, userId: string): Promise<ChallengeDto> {
  await findVisibleChallenge(id)
  await db.challengeParticipant.deleteMany({ where: { challengeId: id, userId } })
  await cacheDel(progressCacheKey(id))
  return getChallenge(id, userId)
}

// ---------------------------------------------------------------- backoffice --

export async function listAdminChallenges(): Promise<ChallengeDto[]> {
  const rows = await db.challenge.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })
  return Promise.all(rows.map(async (row) => toChallengeDto(row, await getProgress(row), { topLimit: LIST_TOP_CONTRIBUTORS })))
}

export async function createChallenge(createdById: string, body: CreateChallengeBody): Promise<ChallengeDto> {
  const row = await db.challenge.create({
    data: {
      title: body.title,
      description: body.description?.trim() || null,
      metric: body.metric,
      target: body.target,
      activityTypes: body.activityTypes,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      createdById,
    },
  })
  return toChallengeDto(row, { participantCount: 0, total: 0, contributors: [] }, { topLimit: LIST_TOP_CONTRIBUTORS })
}

export async function updateChallenge(id: string, body: UpdateChallengeBody): Promise<ChallengeDto> {
  const existing = await db.challenge.findUnique({ where: { id } })
  if (!existing) throw new AppError('Challenge not found', 404, 'CHALLENGE_NOT_FOUND_404')
  const startsAt = body.startsAt ?? existing.startsAt
  const endsAt = body.endsAt ?? existing.endsAt
  if (endsAt <= startsAt) {
    throw new AppError('The end must be after the start', 422, 'VALIDATION_ERROR_422', [
      { field: 'endsAt', message: 'endsAt must be after startsAt' },
    ])
  }
  const row = await db.challenge.update({
    where: { id },
    data: {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.description !== undefined ? { description: body.description?.trim() || null } : {}),
      ...(body.metric !== undefined ? { metric: body.metric } : {}),
      ...(body.target !== undefined ? { target: body.target } : {}),
      ...(body.activityTypes !== undefined ? { activityTypes: body.activityTypes } : {}),
      ...(body.startsAt !== undefined ? { startsAt: body.startsAt } : {}),
      ...(body.endsAt !== undefined ? { endsAt: body.endsAt } : {}),
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
    },
  })
  await cacheDel(progressCacheKey(id))
  return toChallengeDto(row, await getProgress(row), { topLimit: LIST_TOP_CONTRIBUTORS })
}
