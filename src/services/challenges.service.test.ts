import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { Challenge } from '@prisma/client'

/**
 * Community challenges: everyone's public activities add up towards one target.
 *
 * The rules worth pinning: the score follows the challenge's metric, people with
 * nothing logged yet are counted but not ranked, an ended challenge cannot be
 * joined, joining twice is harmless, and the cached total is dropped on change.
 */

vi.mock('../config/env.js', () => ({ env: { CACHE_LEADERBOARD_TTL_SEC: 300 } }))

const challengeFindFirst = vi.fn()
const challengeFindUnique = vi.fn()
const challengeUpdate = vi.fn()
const participantCreateMany = vi.fn()
const participantDeleteMany = vi.fn()
const queryRaw = vi.fn()
vi.mock('../repositories/base.repository.js', () => ({
  db: {
    challenge: {
      findFirst: (...a: unknown[]) => challengeFindFirst(...a),
      findUnique: (...a: unknown[]) => challengeFindUnique(...a),
      update: (...a: unknown[]) => challengeUpdate(...a),
    },
    challengeParticipant: {
      createMany: (...a: unknown[]) => participantCreateMany(...a),
      deleteMany: (...a: unknown[]) => participantDeleteMany(...a),
    },
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
  },
}))

const cacheGet = vi.fn()
const cacheSet = vi.fn()
const cacheDel = vi.fn()
vi.mock('../helpers/cache.js', () => ({
  CACHE_PREFIX: 'cache:api:v1:',
  cacheGet: (...a: unknown[]) => cacheGet(...a),
  cacheSet: (...a: unknown[]) => cacheSet(...a),
  cacheDel: (...a: unknown[]) => cacheDel(...a),
}))

const svc = await import('./challenges.service.js')

const challenge = (over: Partial<Challenge> = {}): Challenge => ({
  id: 'ch-1',
  title: 'Cabaran 100 km Warga ADTEC',
  description: null,
  metric: 'DISTANCE',
  target: 100,
  activityTypes: [],
  startsAt: new Date('2026-12-22T00:00:00Z'),
  endsAt: new Date('2027-01-31T16:00:00Z'),
  isActive: true,
  createdById: null,
  createdAt: new Date('2026-12-21T00:00:00Z'),
  updatedAt: new Date('2026-12-21T00:00:00Z'),
  ...over,
})

const row = (userId: string, km: number, activities = 1, calories = 0) => ({
  userId,
  username: userId,
  name: null,
  profilePictureUrl: null,
  km,
  activities,
  calories,
})

describe('challengeStatus', () => {
  const c = challenge()
  it('is upcoming before the start, active inside, ended from the end on', () => {
    expect(svc.challengeStatus(c, new Date('2026-12-21T00:00:00Z'))).toBe('upcoming')
    expect(svc.challengeStatus(c, new Date('2027-01-10T00:00:00Z'))).toBe('active')
    expect(svc.challengeStatus(c, new Date('2027-01-31T16:00:00Z'))).toBe('ended')
  })
})

describe('summarizeProgress', () => {
  it('scores by distance, ranks best first and keeps people with nothing logged', () => {
    const p = svc.summarizeProgress('DISTANCE', [row('amir', 12.34), row('damia', 0, 0), row('huwaida', 20.05)])
    expect(p.participantCount).toBe(3)
    expect(p.total).toBe(32.4)
    expect(p.contributors.map((c) => [c.username, c.rank, c.value])).toEqual([
      ['huwaida', 1, 20.1],
      ['amir', 2, 12.3],
      ['damia', 3, 0],
    ])
  })

  it('counts activities or calories when the challenge asks for them', () => {
    expect(svc.summarizeProgress('ACTIVITIES', [row('a', 5, 3), row('b', 1, 2)]).total).toBe(5)
    expect(svc.summarizeProgress('CALORIES', [row('a', 5, 1, 300.4), row('b', 1, 1, 99.6)]).total).toBe(400)
  })
})

describe('toChallengeDto', () => {
  const progress = svc.summarizeProgress('DISTANCE', [row('amir', 60), row('damia', 0, 0), row('huwaida', 50)])

  it('caps progress at 100%, marks completion and leaves people with nothing off the podium', () => {
    const dto = svc.toChallengeDto(challenge(), progress, { topLimit: 10, now: new Date('2027-01-10T00:00:00Z') })
    expect(dto.progressPct).toBe(100)
    expect(dto.completed).toBe(true)
    expect(dto.status).toBe('active')
    expect(dto.topContributors.map((c) => c.username)).toEqual(['amir', 'huwaida'])
    expect(dto.viewer).toBeNull()
  })

  it('tells a participant with nothing logged that they joined, without a rank', () => {
    const dto = svc.toChallengeDto(challenge(), progress, { viewerUserId: 'damia', topLimit: 3 })
    expect(dto.viewer).toEqual({ joined: true, value: 0, rank: null })
  })

  it('tells someone who has not joined that they have not', () => {
    const dto = svc.toChallengeDto(challenge(), progress, { viewerUserId: 'stranger', topLimit: 3 })
    expect(dto.viewer).toEqual({ joined: false, value: 0, rank: null })
  })
})

describe('sortForList', () => {
  it('puts running challenges first, then upcoming, then the most recently ended', () => {
    const empty = { participantCount: 0, total: 0, contributors: [] }
    const now = new Date('2027-01-10T00:00:00Z')
    const dto = (id: string, startsAt: string, endsAt: string) =>
      svc.toChallengeDto(challenge({ id, startsAt: new Date(startsAt), endsAt: new Date(endsAt) }), empty, { topLimit: 3, now })
    const sorted = svc.sortForList([
      dto('old', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'),
      dto('soon', '2027-02-01T00:00:00Z', '2027-03-01T00:00:00Z'),
      dto('late-end', '2027-01-01T00:00:00Z', '2027-02-28T00:00:00Z'),
      dto('newer-old', '2026-12-01T00:00:00Z', '2027-01-05T00:00:00Z'),
      dto('early-end', '2027-01-01T00:00:00Z', '2027-01-20T00:00:00Z'),
    ])
    expect(sorted.map((c) => c.id)).toEqual(['early-end', 'late-end', 'soon', 'newer-old', 'old'])
  })
})

describe('joining and leaving', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-10T00:00:00Z'))
    for (const fn of [challengeFindFirst, participantCreateMany, participantDeleteMany, queryRaw, cacheGet, cacheSet, cacheDel]) fn.mockReset()
    cacheGet.mockResolvedValue(null)
    queryRaw.mockResolvedValue([row('user-1', 5)])
  })

  it('adds the member once, even when they tap twice, and drops the cached total', async () => {
    challengeFindFirst.mockResolvedValue(challenge())
    const dto = await svc.joinChallenge('ch-1', 'user-1')
    expect(participantCreateMany).toHaveBeenCalledWith({ data: [{ challengeId: 'ch-1', userId: 'user-1' }], skipDuplicates: true })
    expect(cacheDel).toHaveBeenCalledWith('cache:api:v1:challenges:progress:ch-1')
    expect(dto.viewer).toEqual({ joined: true, value: 5, rank: 1 })
    vi.useRealTimers()
  })

  it('refuses an ended challenge', async () => {
    challengeFindFirst.mockResolvedValue(challenge({ endsAt: new Date('2027-01-01T00:00:00Z') }))
    await expect(svc.joinChallenge('ch-1', 'user-1')).rejects.toMatchObject({ statusCode: 409 })
    expect(participantCreateMany).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('answers 404 for a closed or unknown challenge', async () => {
    challengeFindFirst.mockResolvedValue(null)
    await expect(svc.leaveChallenge('nope', 'user-1')).rejects.toMatchObject({ statusCode: 404 })
    vi.useRealTimers()
  })
})

describe('updateChallenge', () => {
  beforeEach(() => {
    challengeFindUnique.mockReset()
    challengeUpdate.mockReset()
  })

  it('rejects an end before the stored start', async () => {
    challengeFindUnique.mockResolvedValue(challenge())
    await expect(svc.updateChallenge('ch-1', { endsAt: new Date('2026-12-01T00:00:00Z') })).rejects.toMatchObject({
      statusCode: 422,
    })
    expect(challengeUpdate).not.toHaveBeenCalled()
  })
})
