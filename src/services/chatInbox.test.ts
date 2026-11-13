import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The chat inbox: what a new message tells members' inboxes, and how rooms are paged. */

const m = vi.hoisted(() => ({
  broadcast: vi.fn(async () => true),
  memberFindUnique: vi.fn(),
  memberFindMany: vi.fn(),
  roomFindUnique: vi.fn(),
  messageFindFirst: vi.fn(),
  messageCreate: vi.fn(),
  queryRaw: vi.fn(),
  executeRaw: vi.fn(async () => 1),
}))

vi.mock('../helpers/realtimeBroadcast.js', () => ({ broadcastRealtime: m.broadcast }))
vi.mock('../config/redis.js', () => ({ redis: { get: async () => '1', set: async () => 'OK' } }))
vi.mock('./notifications.service.js', () => ({
  actorDisplayLabel: (u: { username?: string | null }) => u.username ?? 'Someone',
  emitNotification: vi.fn(async () => {}),
  markMessageNotificationsReadForRoom: vi.fn(async () => {}),
}))
vi.mock('../repositories/base.repository.js', () => {
  const tx = {
    message: { create: m.messageCreate },
    $executeRaw: m.executeRaw,
  }
  return {
    db: {
      chatRoomMember: { findUnique: m.memberFindUnique, findMany: m.memberFindMany },
      chatRoom: { findUnique: m.roomFindUnique },
      message: { findFirst: m.messageFindFirst },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
      $queryRaw: m.queryRaw,
      $executeRaw: m.executeRaw,
    },
  }
})

const { createMessage, listMyRooms, encodeRoomListCursor, decodeRoomListCursor } = await import(
  './messages.service.js'
)

const ME = 'me-0000'
const PEER = 'peer-0000'

beforeEach(() => {
  vi.clearAllMocks()
  m.memberFindUnique.mockResolvedValue({ roomId: 'dm-x' })
  m.roomFindUnique.mockResolvedValue(null)
  m.messageFindFirst.mockResolvedValue(null)
})

describe('createMessage', () => {
  it("puts the new message on every other member's inbox row", async () => {
    const createdAt = new Date('2026-11-11T13:47:05.000Z')
    m.messageCreate.mockResolvedValue({
      id: 'm9',
      roomId: 'dm-x',
      userId: PEER,
      content: 'helkoo',
      createdAt,
      user: { username: 'amirulhakimi', name: null },
    })
    m.memberFindMany.mockResolvedValue([{ userId: PEER }, { userId: ME }])

    await createMessage(PEER, 'dm-x', 'helkoo')

    expect(m.broadcast).toHaveBeenCalledWith('chat:room:dm-x', 'INSERT', expect.objectContaining({ id: 'm9' }))
    const toInbox = m.broadcast.mock.calls.filter((c) => (c as unknown[])[1] === 'CHAT_ROOM_ACTIVITY') as unknown[][]
    expect(toInbox.map((c) => c[0])).toEqual([`user-events:${ME}`])
    expect(toInbox[0]![2]).toMatchObject({
      roomId: 'dm-x',
      change: 'message',
      lastMessage: {
        text: 'helkoo',
        createdAt: createdAt.toISOString(),
        senderUsername: 'amirulhakimi',
        senderUserId: PEER,
      },
    })
  })
})

describe('room list cursor', () => {
  it('round-trips the last row’s activity time and room', () => {
    const at = new Date('2026-11-11T13:47:05.123Z')
    expect(decodeRoomListCursor(encodeRoomListCursor(at, 'dm-x'))).toEqual({ at, roomId: 'dm-x' })
  })

  it('still reads a cursor from before the inbox was ordered by activity', () => {
    const legacy = Buffer.from(JSON.stringify({ joinedAt: '2026-01-02T03:04:05.000Z', roomId: 'grp' })).toString('base64url')
    expect(decodeRoomListCursor(legacy)).toEqual({ at: new Date('2026-01-02T03:04:05.000Z'), roomId: 'grp' })
  })

  it('rejects anything else', () => {
    expect(decodeRoomListCursor('not-a-cursor')).toBeNull()
  })
})

describe('listMyRooms', () => {
  const membership = (roomId: string) => ({
    roomId,
    userId: ME,
    role: 'MEMBER',
    joinedAt: new Date('2025-01-01T00:00:00.000Z'),
    lastReadAt: null,
    room: { id: roomId, name: roomId, pictureUrl: null, isPublic: false, createdAt: new Date(), updatedAt: new Date(), _count: { members: 2 } },
  })

  it('keeps the newest-activity order whatever order the rows come back in', async () => {
    m.queryRaw
      .mockResolvedValueOnce([
        { roomId: 'grp-busy', activityAt: new Date('2026-11-11T13:47:00.000Z') },
        { roomId: 'grp-quiet', activityAt: new Date('2026-11-01T00:00:00.000Z') },
        { roomId: 'grp-older', activityAt: new Date('2026-10-01T00:00:00.000Z') },
      ])
      .mockResolvedValue([])
    m.memberFindMany.mockResolvedValueOnce([membership('grp-quiet'), membership('grp-busy')])

    const page = await listMyRooms(ME, { limit: 2 })

    expect(page.items.map((r) => r.room.id)).toEqual(['grp-busy', 'grp-quiet'])
    expect(page.hasMore).toBe(true)
    expect(decodeRoomListCursor(page.nextCursor!)).toEqual({
      at: new Date('2026-11-01T00:00:00.000Z'),
      roomId: 'grp-quiet',
    })
  })

  it('gives each room the number of unread messages for the badge', async () => {
    const readAt = new Date('2026-11-12T10:00:00.000Z')
    m.queryRaw
      .mockResolvedValueOnce([{ roomId: 'dm-x', activityAt: new Date('2026-11-12T11:00:00.000Z') }])
      .mockResolvedValueOnce([{ room_id: 'dm-x', last_read_at: readAt, joined_at: new Date('2025-01-01') }])
      .mockResolvedValueOnce([{ roomId: 'dm-x', unread: 7 }])
      .mockResolvedValueOnce([
        { roomId: 'dm-x', content: 'jom', createdAt: new Date('2026-11-12T11:00:00.000Z'), userId: PEER, username: 'amirulhakimi', name: null },
      ])
      .mockResolvedValue([])
    m.memberFindMany.mockResolvedValueOnce([membership('dm-x')]).mockResolvedValue([])

    const page = await listMyRooms(ME, { limit: 10 })

    expect(page.items[0]).toMatchObject({ hasUnread: true, unreadCount: 7 })
  })

  it("reads as no unread when the last message is the viewer's own", async () => {
    m.queryRaw
      .mockResolvedValueOnce([{ roomId: 'dm-x', activityAt: new Date('2026-11-12T11:00:00.000Z') }])
      .mockResolvedValueOnce([{ room_id: 'dm-x', last_read_at: new Date('2026-11-12T10:00:00.000Z'), joined_at: new Date('2025-01-01') }])
      .mockResolvedValueOnce([{ roomId: 'dm-x', unread: 2 }])
      .mockResolvedValueOnce([
        { roomId: 'dm-x', content: 'ok', createdAt: new Date('2026-11-12T11:00:00.000Z'), userId: ME, username: 'pulse_qa', name: null },
      ])
      .mockResolvedValue([])
    m.memberFindMany.mockResolvedValueOnce([membership('dm-x')]).mockResolvedValue([])

    const page = await listMyRooms(ME, { limit: 10 })

    expect(page.items[0]).toMatchObject({ hasUnread: false, unreadCount: 0 })
  })

  it('pages on from the cursor', async () => {
    m.queryRaw.mockResolvedValue([])
    await listMyRooms(ME, { limit: 2, cursor: encodeRoomListCursor(new Date('2026-11-01T00:00:00.000Z'), 'grp-quiet') })
    const values = (m.queryRaw.mock.calls[0] as unknown[]).slice(1)
    const cursorSql = values.find((v) => typeof v === 'object' && v !== null && 'values' in (v as object)) as {
      values: unknown[]
    }
    expect(cursorSql.values).toEqual(['2026-11-01T00:00:00.000Z', 'grp-quiet'])
  })
})
