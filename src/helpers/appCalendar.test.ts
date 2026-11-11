import { describe, expect, it, vi } from 'vitest'

vi.mock('../config/env.js', () => ({ env: { APP_TIMEZONE: 'Asia/Kuala_Lumpur' } }))

const { localDate, localWeekStartDate, localMidnight, monthRange, weekRange, zoneOffsetMs } = await import('./appCalendar.js')

const iso = (d: Date) => d.toISOString()
const day = (d: Date) => d.toISOString().slice(0, 10)

describe('appCalendar (Asia/Kuala_Lumpur, UTC+8)', () => {
  it('knows Malaysia is 8 hours ahead', () => {
    expect(zoneOffsetMs(new Date('2026-11-10T03:04:05.678Z'))).toBe(8 * 3600_000)
  })

  it('puts 7am Monday in Kuala Lumpur (Sunday in UTC) on Monday', () => {
    const mondayMorning = new Date('2026-11-08T23:00:00Z') // Mon 9 Nov, 07:00 local
    expect(day(localDate(mondayMorning))).toBe('2026-11-09')
    expect(day(localWeekStartDate(mondayMorning))).toBe('2026-11-09')
  })

  it('keeps 11pm Sunday in Kuala Lumpur in the week before', () => {
    const sundayNight = new Date('2026-11-15T15:00:00Z') // Sun 15 Nov, 23:00 local
    expect(day(localWeekStartDate(sundayNight))).toBe('2026-11-09')
  })

  it('makes a week run from local Monday 00:00 to the next', () => {
    const { start, end } = weekRange(new Date('2026-11-09T00:00:00Z'))
    expect(iso(start)).toBe('2026-11-08T16:00:00.000Z')
    expect(iso(end)).toBe('2026-11-15T16:00:00.000Z')
  })

  it('makes a month run from the local 1st to the next', () => {
    const { start, end } = monthRange(new Date('2026-11-30T20:00:00Z')) // already 1 Dec locally
    expect(iso(start)).toBe('2026-11-30T16:00:00.000Z')
    expect(iso(end)).toBe('2026-12-31T16:00:00.000Z')
  })

  it('finds local midnight in a zone with daylight saving too', () => {
    // London is on BST (UTC+1) on 1 July.
    expect(iso(localMidnight(new Date('2026-07-01T00:00:00Z'), 'Europe/London'))).toBe('2026-06-30T23:00:00.000Z')
    expect(iso(localMidnight(new Date('2026-12-01T00:00:00Z'), 'Europe/London'))).toBe('2026-12-01T00:00:00.000Z')
  })
})
