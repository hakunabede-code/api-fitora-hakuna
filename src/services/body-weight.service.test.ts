import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Weight history: one row per day, keyed by the Malaysia-time date, so saving
 * twice on the same day replaces the earlier value instead of adding a point.
 */

vi.mock('../config/env.js', () => ({ env: { APP_TIMEZONE: 'Asia/Kuala_Lumpur' } }))

const upsert = vi.fn()
const findMany = vi.fn()
const profileFindUnique = vi.fn()
vi.mock('../repositories/base.repository.js', () => ({
  db: {
    bodyWeightLog: {
      upsert: (...a: unknown[]) => upsert(...a),
      findMany: (...a: unknown[]) => findMany(...a),
    },
    profile: { findUnique: (...a: unknown[]) => profileFindUnique(...a) },
  },
}))

const { todayLogDate, logBodyWeight, getBodyWeightHistory } = await import('./body-weight.service.js')

describe('todayLogDate', () => {
  it('uses the Malaysia date, not the UTC one', () => {
    // 20 Dec 23:30 UTC is already 21 Dec in Kuala Lumpur.
    expect(todayLogDate(new Date('2026-12-20T23:30:00Z'))).toBe('2026-12-21')
  })
})

describe('logBodyWeight', () => {
  beforeEach(() => upsert.mockReset())

  it('upserts on the user and day', async () => {
    await logBodyWeight('user-1', 68.4, '2026-12-21')
    expect(upsert).toHaveBeenCalledWith({
      where: { userId_logDate: { userId: 'user-1', logDate: '2026-12-21' } },
      create: { userId: 'user-1', logDate: '2026-12-21', weightKg: 68.4 },
      update: { weightKg: 68.4 },
    })
  })
})

describe('getBodyWeightHistory', () => {
  beforeEach(() => {
    findMany.mockReset()
    profileFindUnique.mockReset()
  })

  it('reads the window oldest first and turns decimals into numbers', async () => {
    findMany.mockResolvedValue([
      { logDate: '2026-12-01', weightKg: { toString: () => '70.10' } },
      { logDate: '2026-12-21', weightKg: { toString: () => '68.40' } },
    ])
    profileFindUnique.mockResolvedValue({ bodyHeightM: { toString: () => '1.72' } })

    const result = await getBodyWeightHistory('user-1', 30, new Date('2026-12-21T05:00:00Z'))

    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { userId: 'user-1', logDate: { gte: '2026-11-22' } },
      orderBy: { logDate: 'asc' },
    })
    expect(result).toEqual({
      heightM: 1.72,
      entries: [
        { logDate: '2026-12-01', weightKg: 70.1 },
        { logDate: '2026-12-21', weightKg: 68.4 },
      ],
    })
  })

  it('returns a null height when the profile has none', async () => {
    findMany.mockResolvedValue([])
    profileFindUnique.mockResolvedValue(null)
    const result = await getBodyWeightHistory('user-1', 90)
    expect(result).toEqual({ heightM: null, entries: [] })
  })
})
