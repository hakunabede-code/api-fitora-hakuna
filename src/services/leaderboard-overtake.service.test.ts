import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Who hears "X passed you": ahead before this activity, behind after it, closest first, three at most. */

vi.mock('../config/env.js', () => ({ env: { APP_TIMEZONE: 'Asia/Kuala_Lumpur' } }))
const queryRaw = vi.fn()
const told = vi.fn()
const emit = vi.fn()
vi.mock('../repositories/base.repository.js', () => ({
  db: {
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
    user: { findUnique: async () => ({ username: 'amir', name: null }) },
    notification: { findMany: (...a: unknown[]) => told(...a) },
  },
}))
vi.mock('./notifications.service.js', () => ({
  emitNotification: (...a: unknown[]) => emit(...a),
  actorDisplayLabel: (a: { username: string }) => a.username,
}))

const { notifyOvertaken, overtakenBy } = await import('./leaderboard-overtake.service.js')
const ids = (rows: { userId: string }[]) => rows.map((r) => r.userId)

describe('overtakenBy', () => {
  // amir had 8 km, logged 5, now has 13.
  const totals = [
    { userId: 'still-ahead', km: 20 },
    { userId: 'amir', km: 13 },
    { userId: 'passed-near', km: 12.5 },
    { userId: 'passed-far', km: 9 },
    { userId: 'already-behind', km: 7 },
  ]

  it('names only the people this activity took amir past', () => {
    expect(ids(overtakenBy('amir', 5, totals))).toEqual(['passed-near', 'passed-far'])
  })

  it('counts someone who was level before', () => {
    expect(ids(overtakenBy('amir', 5, [{ userId: 'amir', km: 13 }, { userId: 'level', km: 8 }]))).toEqual(['level'])
  })

  it('tells the three closest at most, and nobody on a tie', () => {
    const many = [10, 11, 12, 12.5, 13].map((km, i) => ({ userId: `u${i}`, km }))
    expect(ids(overtakenBy('amir', 13, [...many, { userId: 'amir', km: 13 }]))).toEqual(['u3', 'u2', 'u1'])
  })
})

describe('notifyOvertaken', () => {
  beforeEach(() => vi.clearAllMocks())
  const now = new Date('2026-12-17T04:00:00Z') // a Thursday
  const totals = [{ userId: 'amir', km: 13 }, { userId: 'near', km: 12.5 }, { userId: 'far', km: 9 }]

  it('tells each person passed, unless they heard it from the same rival this week', async () => {
    queryRaw.mockResolvedValue(totals)
    told.mockResolvedValue([{ userId: 'far' }])
    expect(await notifyOvertaken('amir', { distance: 5, isPublic: true, startedAt: now }, now)).toBe(1)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: 'near',
        type: 'LEADERBOARD',
        title: 'amir passed you on the leaderboard',
        body: '13 km to your 12.5 km this week.',
      }),
    )
  })

  it('stays quiet about private activities and other weeks', async () => {
    await notifyOvertaken('amir', { distance: 5, isPublic: false, startedAt: now }, now)
    await notifyOvertaken('amir', { distance: 5, isPublic: true, startedAt: new Date('2026-12-10T04:00:00Z') }, now)
    expect(queryRaw).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  })
})
