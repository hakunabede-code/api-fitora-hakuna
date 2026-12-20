import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Who may host, join and cancel a group session, and when. */

const db = {
  meetup: { count: vi.fn(), create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  meetupMember: { deleteMany: vi.fn() },
  $transaction: vi.fn(),
}
const tx = { $queryRaw: vi.fn(), meetupMember: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn() } }
const push = vi.fn()
const claimOnce = vi.fn()

vi.mock('../config/env.js', () => ({ env: { APP_TIMEZONE: 'Asia/Kuala_Lumpur' } }))
vi.mock('../config/logger.js', () => ({ default: { warn: vi.fn() } }))
vi.mock('../repositories/base.repository.js', () => ({ db }))
vi.mock('../helpers/frontendOrigin.js', () => ({ resolvePublicWebBaseForEmailLinks: () => 'https://app.test' }))
vi.mock('../redis/claimOnce.js', () => ({ claimOnce }))
vi.mock('./auth/userPayload.js', () => ({ profilePictureDocs: {} }))
vi.mock('./storage/storage.service.js', () => ({ resolveProfilePicturePublicUrl: () => null }))
vi.mock('./push/push.service.js', () => ({ sendWebPushToUser: push }))
vi.mock('./notifications.service.js', () => ({ actorDisplayLabel: (a: { username: string }) => a.username }))

const service = await import('./meetups.service.js')

const now = new Date('2026-12-20T02:00:00Z')
const hours = (n: number) => new Date(now.getTime() + n * 60 * 60 * 1000)
const who = (id: string) => ({ userId: id, username: id, name: null, documents: [] })
const row = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  hostId: 'host',
  title: 'Jom lari petang',
  sport: 'RUNNING',
  place: 'Taman tasik',
  note: null,
  startsAt: hours(5),
  capacity: 2,
  cancelledAt: null,
  host: who('host'),
  members: [{ user: who('host') }],
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  push.mockResolvedValue({ sent: 1, failed: 0 })
  claimOnce.mockResolvedValue(true)
  db.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx))
  db.meetup.findFirst.mockResolvedValue(row())
  tx.$queryRaw.mockResolvedValue([{ capacity: 2, startsAt: hours(5), cancelledAt: null }])
  tx.meetupMember.findUnique.mockResolvedValue(null)
  tx.meetupMember.count.mockResolvedValue(1)
})

describe('createMeetup', () => {
  const body = { title: 'Jom', sport: 'RUNNING' as const, place: 'Taman', startsAt: hours(5) }

  it('makes the host the first member', async () => {
    db.meetup.count.mockResolvedValue(4)
    db.meetup.create.mockResolvedValue(row())
    const dto = await service.createMeetup('host', body, now)
    expect(db.meetup.create.mock.calls[0]?.[0].data.members).toEqual({ create: { userId: 'host' } })
    expect(dto).toMatchObject({ memberCount: 1, isFull: false, status: 'upcoming', viewer: { joined: true, isHost: true } })
  })

  it('refuses the past, more than 60 days ahead, and a sixth upcoming session', async () => {
    await expect(service.createMeetup('host', { ...body, startsAt: hours(0) }, now)).rejects.toMatchObject({ statusCode: 422 })
    await expect(service.createMeetup('host', { ...body, startsAt: hours(60 * 24 + 1) }, now)).rejects.toMatchObject({ statusCode: 422 })
    db.meetup.count.mockResolvedValue(5)
    await expect(service.createMeetup('host', body, now)).rejects.toMatchObject({ errorCode: 'MEETUP_LIMIT_409' })
    expect(db.meetup.create).not.toHaveBeenCalled()
  })
})

describe('joinMeetup', () => {
  it('adds the member and tells the host', async () => {
    db.meetup.findFirst.mockResolvedValue(row({ members: [{ user: who('host') }, { user: who('damia') }] }))
    const dto = await service.joinMeetup('m1', 'damia', now)
    expect(tx.meetupMember.create).toHaveBeenCalledWith({ data: { meetupId: 'm1', userId: 'damia' } })
    expect(dto).toMatchObject({ memberCount: 2, isFull: true, viewer: { joined: true, isHost: false } })
    expect(push).toHaveBeenCalledWith('host', expect.objectContaining({ url: 'https://app.test/meetups/m1' }))
  })

  it('tells the host once, however often someone joins and leaves', async () => {
    claimOnce.mockResolvedValue(false)
    await service.joinMeetup('m1', 'damia', now)
    expect(tx.meetupMember.create).toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('refuses a full, started or cancelled session', async () => {
    tx.meetupMember.count.mockResolvedValueOnce(2)
    await expect(service.joinMeetup('m1', 'damia', now)).rejects.toMatchObject({ errorCode: 'MEETUP_FULL_409' })
    for (const state of [{ startsAt: now, cancelledAt: null }, { startsAt: hours(5), cancelledAt: now }]) {
      tx.$queryRaw.mockResolvedValueOnce([{ capacity: 2, ...state }])
      await expect(service.joinMeetup('m1', 'damia', now)).rejects.toMatchObject({ errorCode: 'MEETUP_CLOSED_409' })
    }
    expect(tx.meetupMember.create).not.toHaveBeenCalled()
  })

  it('changes nothing for someone already in, even when it is full', async () => {
    tx.meetupMember.findUnique.mockResolvedValue({ userId: 'damia' })
    tx.meetupMember.count.mockResolvedValue(2)
    await service.joinMeetup('m1', 'damia', now)
    expect(tx.meetupMember.create).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })
})

describe('leaving and cancelling', () => {
  it('keeps the host from leaving, and others from cancelling', async () => {
    await expect(service.leaveMeetup('m1', 'host')).rejects.toMatchObject({ errorCode: 'MEETUP_HOST_CANNOT_LEAVE_409' })
    await expect(service.cancelMeetup('m1', 'damia', now)).rejects.toMatchObject({ statusCode: 403 })
    expect(db.meetup.updateMany).not.toHaveBeenCalled()
  })

  it('tells everyone but the host, and only the first time', async () => {
    db.meetup.findFirst.mockResolvedValue(row({ members: ['host', 'damia', 'amirul'].map((id) => ({ user: who(id) })) }))
    db.meetup.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    await service.cancelMeetup('m1', 'host', now)
    await service.cancelMeetup('m1', 'host', now)
    expect(push.mock.calls.map((c) => c[0])).toEqual(['damia', 'amirul'])
  })
})
