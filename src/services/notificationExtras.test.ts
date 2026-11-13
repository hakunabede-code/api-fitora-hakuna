import { beforeEach, describe, expect, it, vi } from 'vitest'

/** What a notification row shows beside its text: the post's thumbnail and Follow back state. */

const m = vi.hoisted(() => ({
  postFindMany: vi.fn(),
  followFindMany: vi.fn(),
  resolveImages: vi.fn(async (urls: (string | null)[]) => urls.map((u) => (u ? `signed:${u}` : null))),
}))

vi.mock('../repositories/base.repository.js', () => ({
  db: { post: { findMany: m.postFindMany }, follow: { findMany: m.followFindMany } },
}))
vi.mock('./postImageUrl.service.js', () => ({ batchResolvePostImageUrls: m.resolveImages }))
vi.mock('../helpers/realtimeBroadcast.js', () => ({ broadcastRealtime: vi.fn(async () => true) }))
vi.mock('./push/push.service.js', () => ({ sendWebPushToUser: vi.fn(async () => {}) }))
vi.mock('./notification-preferences.service.js', () => ({ isPushNotificationEnabled: vi.fn(async () => false) }))
vi.mock('./auth/userPayload.js', () => ({ profilePictureDocs: {} }))
vi.mock('./storage/storage.service.js', () => ({ resolveProfilePicturePublicUrl: () => null }))
vi.mock('../helpers/frontendOrigin.js', () => ({ resolvePublicWebBaseForEmailLinks: () => 'https://fitora.test' }))

const { withNotificationExtras, notificationTargetUrl } = await import('./notifications.service.js')
type Dto = Parameters<typeof notificationTargetUrl>[0]

const ME = 'me-0000'
const AMIR = 'amir-0000'
const KIN = 'kin-0000'

const notif = (over: Partial<Dto>): Dto => ({
  id: 'n1',
  type: 'like',
  title: 'liked your post',
  body: '',
  read: false,
  createdAt: '2026-11-13T00:00:00.000Z',
  postId: null,
  commentId: null,
  roomId: null,
  actorUserId: null,
  actorUsername: null,
  actorName: null,
  actorProfilePictureUrl: null,
  postPreview: null,
  viewerFollowsActor: null,
  actorFollowsViewer: null,
  ...over,
})

const walk = Array.from({ length: 200 }, (_, i) => [3.1 + i * 0.0001, 101.6 + i * 0.0001])

beforeEach(() => {
  vi.clearAllMocks()
  m.postFindMany.mockResolvedValue([])
  m.followFindMany.mockResolvedValue([])
})

describe('withNotificationExtras', () => {
  it('shows a photo post by its first photo, signed', async () => {
    m.postFindMany.mockResolvedValue([{ id: 'p1', userId: ME, imageUrl: 'raw/p1.jpg', activity: null }])
    const [row] = await withNotificationExtras(ME, [notif({ postId: 'p1', actorUserId: KIN })])
    expect(row!.postPreview).toEqual({ imageUrl: 'signed:raw/p1.jpg', route: null })
  })

  it('shows a route post by a few points of its route', async () => {
    m.postFindMany.mockResolvedValue([
      { id: 'p2', userId: ME, imageUrl: null, activity: { id: 'a2', route: { trackedPath: walk } } },
    ])
    const [row] = await withNotificationExtras(ME, [notif({ postId: 'p2' })])
    expect(row!.postPreview?.imageUrl).toBeNull()
    expect(row!.postPreview?.route?.length).toBe(32)
    expect(row!.postPreview?.route?.[0]).toEqual(walk[0])
  })

  it('only looks at posts the viewer may see', async () => {
    await withNotificationExtras(ME, [notif({ postId: 'p3' })])
    const where = m.postFindMany.mock.calls[0]![0].where
    expect(where.hiddenAt).toBeNull()
    expect(where.OR).toEqual([{ userId: ME }, { visibility: 'PUBLIC' }])
  })

  it('leaves out a post with nothing to show', async () => {
    m.postFindMany.mockResolvedValue([{ id: 'p4', userId: ME, imageUrl: null, activity: null }])
    const [row] = await withNotificationExtras(ME, [notif({ postId: 'p4' })])
    expect(row!.postPreview).toBeNull()
  })

  it('says who follows whom: follow back for a new follower, message for a friend', async () => {
    m.followFindMany.mockResolvedValue([
      { followerId: KIN, followingId: ME },
      { followerId: AMIR, followingId: ME },
      { followerId: ME, followingId: AMIR },
    ])
    const rows = await withNotificationExtras(ME, [
      notif({ id: 'n1', type: 'follow', actorUserId: KIN }),
      notif({ id: 'n2', type: 'follow', actorUserId: AMIR }),
    ])
    expect(rows[0]).toMatchObject({ viewerFollowsActor: false, actorFollowsViewer: true })
    expect(rows[1]).toMatchObject({ viewerFollowsActor: true, actorFollowsViewer: true })
  })

  it('asks the database twice for the whole page, and not at all when there is nothing to look up', async () => {
    await withNotificationExtras(ME, [notif({ type: 'leaderboard' })])
    expect(m.postFindMany).not.toHaveBeenCalled()
    expect(m.followFindMany).not.toHaveBeenCalled()
    await withNotificationExtras(
      ME,
      Array.from({ length: 20 }, (_, i) => notif({ id: `n${i}`, postId: `p${i % 3}`, actorUserId: `u${i % 4}` })),
    )
    expect(m.postFindMany).toHaveBeenCalledTimes(1)
    expect(m.followFindMany).toHaveBeenCalledTimes(1)
    expect(m.postFindMany.mock.calls[0]![0].where.id.in).toHaveLength(3)
  })

  it('keeps the list when photos cannot be signed', async () => {
    m.resolveImages.mockRejectedValueOnce(new Error('storage down'))
    m.postFindMany.mockResolvedValue([
      { id: 'p5', userId: ME, imageUrl: 'raw/p5.jpg', activity: { id: 'a5', route: { trackedPath: walk } } },
    ])
    const [row] = await withNotificationExtras(ME, [notif({ postId: 'p5' })])
    expect(row!.postPreview?.imageUrl).toBeNull()
    expect(row!.postPreview?.route?.length).toBe(32)
  })
})

describe('notificationTargetUrl', () => {
  it('opens the post itself from a push notification', () => {
    expect(notificationTargetUrl(notif({ postId: 'p1' }))).toBe('https://fitora.test/feed?post=p1')
  })
})
