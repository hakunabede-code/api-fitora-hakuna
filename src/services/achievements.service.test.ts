import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Badges and weekly streaks are worked out from activities on every read.
 *
 * The rules worth pinning: an empty current week does not break a streak yet,
 * a skipped week does, badges cap their progress at the target, and other
 * people's profiles only count public activities.
 */

vi.mock('../config/env.js', () => ({ env: { APP_TIMEZONE: 'Asia/Kuala_Lumpur' } }))

const activityFindMany = vi.fn()
vi.mock('../repositories/base.repository.js', () => ({
  db: { activity: { findMany: (...a: unknown[]) => activityFindMany(...a) } },
}))

const { weeklyStreaks, buildBadges, getAchievements } = await import('./achievements.service.js')

const WEEK = 7 * 24 * 60 * 60 * 1000
// Monday 21 Dec 2026, 00:00 Malaysia time.
const thisWeek = new Date('2026-12-20T16:00:00.000Z')
const weeksAgo = (n: number) => new Date(thisWeek.getTime() - n * WEEK)

describe('weeklyStreaks', () => {
  it('is zero with no activity', () => {
    expect(weeklyStreaks([], thisWeek)).toEqual({ current: 0, best: 0 })
  })

  it('counts back from this week', () => {
    expect(weeklyStreaks([thisWeek, weeksAgo(1), weeksAgo(2)], thisWeek)).toEqual({ current: 3, best: 3 })
  })

  it('keeps the streak alive while this week is still empty', () => {
    expect(weeklyStreaks([weeksAgo(1), weeksAgo(2)], thisWeek).current).toBe(2)
  })

  it('breaks once a whole week is skipped, but remembers the best run', () => {
    const weeks = [weeksAgo(2), weeksAgo(5), weeksAgo(6), weeksAgo(7), weeksAgo(8)]
    expect(weeklyStreaks(weeks, thisWeek)).toEqual({ current: 0, best: 4 })
  })

  it('counts several activities in one week once', () => {
    expect(weeklyStreaks([thisWeek, new Date(thisWeek), weeksAgo(1)], thisWeek).current).toBe(2)
  })
})

describe('buildBadges', () => {
  it('marks earned badges and caps progress at the target', () => {
    const badges = buildBadges({ activityCount: 12, distanceKm: 63.24, longestRunKm: 5.04, bestStreak: 2 })
    const byId = Object.fromEntries(badges.map((b) => [b.id, b]))
    expect(byId.first_activity).toEqual({ id: 'first_activity', earned: true, progress: 1, target: 1 })
    expect(byId.activities_10?.earned).toBe(true)
    expect(byId.activities_50).toEqual({ id: 'activities_50', earned: false, progress: 12, target: 50 })
    expect(byId.distance_50km?.earned).toBe(true)
    expect(byId.distance_100km?.progress).toBe(63.2)
    expect(byId.run_5k?.earned).toBe(true)
    expect(byId.run_10k?.earned).toBe(false)
    expect(byId.streak_4_weeks).toEqual({ id: 'streak_4_weeks', earned: false, progress: 2, target: 4 })
  })
})

describe('getAchievements', () => {
  beforeEach(() => activityFindMany.mockReset())

  it('sums distance, finds the longest run and only counts public activities when asked', async () => {
    activityFindMany.mockResolvedValue([
      { startedAt: new Date('2026-12-21T01:00:00Z'), distance: 6.2, type: 'RUNNING' },
      { startedAt: new Date('2026-12-15T01:00:00Z'), distance: 20, type: 'CYCLING' },
      { startedAt: new Date('2026-12-08T01:00:00Z'), distance: 3.1, type: 'RUNNING' },
    ])

    const result = await getAchievements('user-1', { publicOnly: true, now: new Date('2026-12-21T05:00:00Z') })

    const where = activityFindMany.mock.calls[0]?.[0]?.where
    expect(where).toMatchObject({ userId: 'user-1', isPublic: true })
    expect(result.totals).toEqual({ activities: 3, distanceKm: 29.3 })
    expect(result.weeklyStreak).toEqual({ current: 3, best: 3 })
    expect(result.badges.find((b) => b.id === 'run_5k')?.earned).toBe(true)
  })

  it('counts private activities on the owner\'s own view', async () => {
    activityFindMany.mockResolvedValue([])
    await getAchievements('user-1')
    expect(activityFindMany.mock.calls[0]?.[0]?.where).not.toHaveProperty('isPublic')
  })
})
