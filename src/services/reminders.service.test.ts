import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Reminders go out on quiet days 3, 7 and 14 in Malaysia time, then stop. */

vi.mock('../config/env.js', () => ({ env: { APP_TIMEZONE: 'Asia/Kuala_Lumpur' } }))
const queryRaw = vi.fn()
const claimOnce = vi.fn()
const push = vi.fn()
vi.mock('../repositories/base.repository.js', () => ({ db: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }))
vi.mock('../redis/claimOnce.js', () => ({ claimOnce: (...a: unknown[]) => claimOnce(...a) }))
vi.mock('../config/logger.js', () => ({ default: { info: vi.fn() } }))
vi.mock('../helpers/frontendOrigin.js', () => ({ resolvePublicWebBaseForEmailLinks: () => 'https://app.test' }))
vi.mock('./push/push.service.js', () => ({ sendWebPushToUser: (...a: unknown[]) => push(...a) }))

const { daysSince, isReminderDay, sendActivityReminders } = await import('./reminders.service.js')
const now = new Date('2026-12-20T10:43:00Z') // 18:43 on the 20th in Kuala Lumpur

describe('daysSince', () => {
  it('counts Malaysia calendar days, not 24-hour blocks', () => {
    expect(daysSince(new Date('2026-12-16T16:30:00Z'), now)).toBe(3) // 00:30 on the 17th
    expect(daysSince(new Date('2026-12-16T15:30:00Z'), now)).toBe(4) // 23:30 on the 16th
    expect(daysSince(now, now)).toBe(0)
  })
})

describe('isReminderDay', () => {
  it('is true only on days 3, 7 and 14', () => {
    const quietFor = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
    const hits = Array.from({ length: 40 }, (_, d) => d).filter((d) => isReminderDay(quietFor(d), now))
    expect(hits).toEqual([3, 7, 14])
  })
})

describe('sendActivityReminders', () => {
  beforeEach(() => vi.clearAllMocks())
  const ago = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000)

  it('pushes only to members whose day it is, and counts the ones that arrived', async () => {
    claimOnce.mockResolvedValue(true)
    queryRaw.mockResolvedValue([
      { userId: 'quiet-3', last: ago(3) },
      { userId: 'quiet-5', last: ago(5) },
      { userId: 'quiet-7', last: ago(7) },
    ])
    push.mockResolvedValueOnce({ sent: 1, failed: 0 }).mockRejectedValueOnce(new Error('push down'))
    expect(await sendActivityReminders(now)).toEqual({ due: 2, sent: 1 })
    expect(push.mock.calls.map((c) => c[0])).toEqual(['quiet-3', 'quiet-7'])
    expect(push.mock.calls[0]?.[1]).toMatchObject({ body: expect.stringContaining('3 days') })
  })

  it('does nothing when today has already been handled', async () => {
    claimOnce.mockResolvedValue(false)
    expect(await sendActivityReminders(now)).toEqual({ due: 0, sent: 0 })
    expect(claimOnce).toHaveBeenCalledWith('reminders:2026-12-20', expect.any(Number))
    expect(queryRaw).not.toHaveBeenCalled()
  })
})
