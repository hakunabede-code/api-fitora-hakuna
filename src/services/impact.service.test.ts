import { describe, expect, it, vi } from 'vitest'

/**
 * The backoffice Impact charts: twelve Malaysia-time weeks, oldest first, with
 * empty weeks shown as zero so a quiet week is a dip rather than a gap.
 */

vi.mock('../config/env.js', () => ({ env: { APP_TIMEZONE: 'Asia/Kuala_Lumpur', CACHE_STATS_DASHBOARD_TTL_SEC: 45 } }))
vi.mock('../repositories/base.repository.js', () => ({ db: {} }))

const { recentWeekKeys, fillWeeks } = await import('./impact.service.js')

describe('recentWeekKeys', () => {
  it('lists the last Mondays in Malaysia time, oldest first', () => {
    // Sunday 20 Dec 23:00 UTC is already Monday 21 Dec in Kuala Lumpur.
    expect(recentWeekKeys(3, new Date('2026-12-20T23:00:00Z'))).toEqual(['2026-12-07', '2026-12-14', '2026-12-21'])
  })
})

describe('fillWeeks', () => {
  it('lines rows up by week and fills the gaps with zero', () => {
    const weeks = fillWeeks(
      ['2026-12-07', '2026-12-14', '2026-12-21'],
      [{ week: '2026-12-14', activeMembers: 4, km: 31.26, activities: 9 }],
      [{ week: '2026-12-07', n: 2 }],
      [{ week: '2026-12-21', n: 5 }],
    )
    expect(weeks).toEqual([
      { weekStart: '2026-12-07', activeMembers: 0, km: 0, activities: 0, newMembers: 2, posts: 0 },
      { weekStart: '2026-12-14', activeMembers: 4, km: 31.3, activities: 9, newMembers: 0, posts: 0 },
      { weekStart: '2026-12-21', activeMembers: 0, km: 0, activities: 0, newMembers: 0, posts: 5 },
    ])
  })
})
