import { randomUUID } from 'node:crypto'
import { AppError } from '../errors/AppError.js'
import { db } from '../repositories/base.repository.js'
import { Prisma } from '@prisma/client'
import { profilePictureDocs } from './auth/userPayload.js'
import { areMutualFriends, listMutualFriendPeerIds } from './follows.service.js'
import { fileTypeFromBuffer } from 'file-type'
import { uploadToStorage } from './storage/storage.service.js'
import { supabaseFailureDetail } from '../errors/supabaseAuthErrorMap.js'
import type { UploadedFile } from '../types/context.js'
import { supabaseAdmin } from '../config/supabase.js'
import { broadcastRealtime } from '../helpers/realtimeBroadcast.js'
import { REALTIME_EVENTS } from '../constants/realtime-events.js'
import logger from '../config/logger.js'
import { redis } from '../config/redis.js'
import { CACHE_PREFIX } from '../helpers/cache.js'
import {
  actorDisplayLabel,
  emitNotification,
  markMessageNotificationsReadForRoom,
} from './notifications.service.js'

export const COMMUNITY_CHAT_ROOM_ID = 'fitora-community'

const DM_SYNC_COOLDOWN_SEC = 86_400
const DEFAULT_ROOMS_PAGE_SIZE = 50
/** The inbox badge counts unread messages up to here ("99+" beyond). */
export const UNREAD_COUNT_CAP = 100

/** Inbox pages run newest activity first; the cursor is the last row's activity time and room. */
export function encodeRoomListCursor(activityAt: Date, roomId: string): string {
  return Buffer.from(JSON.stringify({ at: activityAt.toISOString(), roomId }), 'utf8').toString(
    'base64url',
  )
}

export function decodeRoomListCursor(raw: string): { at: Date; roomId: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      at?: string
      /** Cursors from before the inbox was ordered by activity. */
      joinedAt?: string
      roomId?: string
    }
    const iso = parsed.at ?? parsed.joinedAt
    if (!iso || !parsed.roomId) return null
    const at = new Date(iso)
    if (Number.isNaN(at.getTime())) return null
    return { at, roomId: parsed.roomId }
  } catch {
    return null
  }
}

/** Debounced background DM room creation for mutual friends (not on list hot path). */
export function scheduleMutualFriendDmRoomSync(viewerId: string): void {
  void (async () => {
    const lockKey = `${CACHE_PREFIX}dm-sync:${viewerId}`
    try {
      const locked = await redis.get(lockKey)
      if (locked) return
      await redis.set(lockKey, '1', { ex: DM_SYNC_COOLDOWN_SEC })
    } catch {
      // fail-open: proceed without lock
    }
    await syncMutualFriendDmRoomsIfNeeded(viewerId).catch(() => undefined)
  })()
}

const messageUserSelect = {
  userId: true,
  username: true,
  name: true,
  type: true,
  documents: profilePictureDocs,
} as const

const messageWithReplyInclude = {
  user: { select: messageUserSelect },
  replyTo: {
    select: {
      id: true,
      content: true,
      deletedAt: true,
      userId: true,
      user: { select: messageUserSelect },
    },
  },
} as const

type ChatRoomBroadcastEvent =
  | typeof REALTIME_EVENTS.CHAT_INSERT
  | typeof REALTIME_EVENTS.CHAT_UPDATE
  | typeof REALTIME_EVENTS.CHAT_DELETE
  | typeof REALTIME_EVENTS.CHAT_READ_RECEIPT
  | typeof REALTIME_EVENTS.CHAT_TYPING

async function safeBroadcastToRoom(
  roomId: string,
  event: ChatRoomBroadcastEvent,
  payload: unknown,
): Promise<void> {
  await broadcastRealtime(`chat:room:${roomId}`, event, payload)
}

async function safeBroadcastUserEvent(
  userId: string,
  event: string,
  payload: unknown,
): Promise<void> {
  await broadcastRealtime(`user-events:${userId}`, event, payload)
}

function parseImageMessageContent(content: string): { type: 'image'; url: string } | null {
  const trimmed = content.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const parsed = JSON.parse(trimmed) as { type?: string; url?: string }
    if (parsed.type === 'image' && typeof parsed.url === 'string' && parsed.url.trim()) {
      return { type: 'image', url: parsed.url.trim() }
    }
  } catch {
    return null
  }
  return null
}

function serializeImageMessageContent(url: string): string {
  return JSON.stringify({ type: 'image', url })
}

function chatMessagePreview(content: string, maxLen = 120): string {
  if (parseImageMessageContent(content)) return '[Image]'
  const text = content.replace(/\s+/g, ' ').trim()
  if (!text) return 'New message'
  if (text.length <= maxLen) return text
  return `${text.slice(0, maxLen - 1)}…`
}

/** In-app + web push for other room members (not community). */
async function notifyChatMessageRecipients(
  roomId: string,
  actorUserId: string,
  message: { content: string; user: { username?: string | null; name?: string | null } },
): Promise<void> {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) return

  const room = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: {
      name: true,
      members: { select: { userId: true } },
    },
  })
  if (!room) return

  const recipients = room.members.map((m) => m.userId).filter((uid) => uid !== actorUserId)
  if (recipients.length === 0) return

  const sender = actorDisplayLabel(message.user)
  const preview = chatMessagePreview(message.content)
  const isDm = room.members.length <= 2
  const title = isDm ? sender : room.name.trim() || sender
  const body = isDm ? preview : `${sender}: ${preview}`

  await Promise.all(
    recipients.map((recipientUserId) =>
      emitNotification({
        recipientUserId,
        actorUserId,
        type: 'MESSAGE',
        title,
        body,
        roomId,
      }),
    ),
  )
}

/** What happened in a room, for members' inboxes: membership, a rename, or a new or unsent message. */
type ChatRoomActivityChange = 'joined' | 'left' | 'removed' | 'updated' | 'message' | 'unsent'

/** The inbox row's preview, in the shape `listMyRooms` returns it. */
type ChatRoomLastMessage = {
  text: string
  createdAt: string
  senderUsername: string
  senderUserId: string
}

function lastMessageOf(row: {
  content: string
  createdAt: Date
  userId: string
  user: { username?: string | null; name?: string | null }
}): ChatRoomLastMessage {
  return {
    text: chatMessagePreview(row.content, 500),
    createdAt: row.createdAt.toISOString(),
    senderUsername: row.user.username?.trim() || row.user.name?.trim() || 'Someone',
    senderUserId: row.userId,
  }
}

async function notifyChatRoomMembership(
  userId: string,
  roomId: string,
  change: ChatRoomActivityChange,
  actorUserId: string,
  lastMessage?: ChatRoomLastMessage,
): Promise<void> {
  await safeBroadcastUserEvent(userId, REALTIME_EVENTS.CHAT_ROOM_ACTIVITY, {
    roomId,
    actorUserId,
    change,
    ...(lastMessage ? { lastMessage } : {}),
    at: new Date().toISOString(),
  })
}

async function fanoutChatRoomActivity(
  roomId: string,
  actorUserId: string,
  change: ChatRoomActivityChange,
  lastMessage?: ChatRoomLastMessage,
): Promise<void> {
  // Skip community room — too many members, not worth the fanout cost
  if (roomId === COMMUNITY_CHAT_ROOM_ID) return

  const members = await db.chatRoomMember.findMany({
    where: { roomId },
    select: { userId: true },
  })
  await Promise.all(
    members
      .map((m) => m.userId)
      .filter((uid) => uid !== actorUserId)
      .map((uid) => notifyChatRoomMembership(uid, roomId, change, actorUserId, lastMessage)),
  )
}

async function assertRoomMember(userId: string, roomId: string): Promise<void> {
  const member = await db.chatRoomMember.findUnique({
    where: {
      roomId_userId: { roomId, userId },
    },
    select: { roomId: true },
  })
  if (!member) throw new AppError('You are not a member of this chat room', 403, 'CHAT_ROOM_FORBIDDEN_403')
}

async function assertRoomModerator(userId: string, roomId: string): Promise<void> {
  const member = await db.chatRoomMember.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: { role: true },
  })
  if (!member) throw new AppError('You are not a member of this chat room', 403, 'CHAT_ROOM_FORBIDDEN_403')
  if (member.role !== 'MODERATOR') {
    throw new AppError('Only group admins can do this', 403, 'CHAT_ROOM_ADMIN_REQUIRED_403')
  }
}

/** Updates viewer read cursor (send & open-thread flows). Uses SQL so it still works if Prisma Client is stale vs schema. */
async function bumpMemberLastRead(
  roomId: string,
  userId: string,
  at: Date = new Date(),
): Promise<Date> {
  await db.$executeRaw`
    UPDATE chat_room_members
    SET last_read_at = ${at}
    WHERE room_id = ${roomId}
      AND user_id = ${userId}
  `
  return at
}

export async function markRoomRead(viewerUserId: string, roomId: string) {
  await assertRoomMember(viewerUserId, roomId)
  const now = new Date()
  await bumpMemberLastRead(roomId, viewerUserId, now)
  await markMessageNotificationsReadForRoom(viewerUserId, roomId)
  await safeBroadcastToRoom(roomId, REALTIME_EVENTS.CHAT_READ_RECEIPT, {
    userId: viewerUserId,
    lastReadAt: now.toISOString(),
  })
  return { ok: true as const }
}

export async function getRoomReadStatus(viewerUserId: string, roomId: string) {
  await assertRoomMember(viewerUserId, roomId)
  const members = await db.chatRoomMember.findMany({
    where: { roomId },
    select: { userId: true, lastReadAt: true },
  })
  const out: Record<string, string | null> = {}
  for (const m of members) {
    out[m.userId] = m.lastReadAt?.toISOString() ?? null
  }
  return out
}

export async function listMessages(
  userId: string,
  roomId: string,
  limit: number,
  before?: string,
) {
  const room = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: { id: true },
  })
  if (!room) throw new AppError('Chat room not found', 404, 'CHAT_ROOM_NOT_FOUND_404')
  await assertRoomMember(userId, roomId)

  const take = Math.min(Math.max(limit, 1), 100)
  let where: Prisma.MessageWhereInput = { roomId }

  if (before?.trim()) {
    const anchor = await db.message.findFirst({
      where: { id: before.trim(), roomId },
      select: { id: true, createdAt: true },
    })
    if (!anchor) {
      throw new AppError('Message not found', 404, 'MESSAGE_NOT_FOUND_404')
    }
    where = {
      roomId,
      OR: [
        { createdAt: { lt: anchor.createdAt } },
        { createdAt: anchor.createdAt, id: { lt: anchor.id } },
      ],
    }
  }

  const rows = await db.message.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
    include: messageWithReplyInclude,
  })
  const items = rows.reverse()
  return { items, hasMore: rows.length === take }
}

/** Public bucket used for profile avatars — chat images live under `chat/`. */
const CHAT_IMAGE_BUCKET = 'profiles'

export async function uploadChatImage(
  userId: string,
  roomId: string,
  file: UploadedFile,
): Promise<{ url: string }> {
  await assertRoomMember(userId, roomId)

  const detected = await fileTypeFromBuffer(file.buffer)
  const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
  if (!detected || !allowed.has(detected.mime)) {
    throw new AppError(
      'Image must be JPEG, PNG, WebP, or HEIC',
      400,
      'INVALID_FILE_TYPE_400',
    )
  }

  const sharp = (await import('sharp')).default
  let webpBuffer: Buffer
  try {
    webpBuffer = await sharp(file.buffer)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer()
  } catch (err) {
    logger.warn({ err, roomId }, 'chat image processing failed')
    throw new AppError('Could not process image', 400, 'INVALID_FILE_TYPE_400')
  }

  const objectPath = `chat/${roomId}/${randomUUID()}.webp`
  const { error } = await supabaseAdmin.storage.from(CHAT_IMAGE_BUCKET).upload(objectPath, webpBuffer, {
    contentType: 'image/webp',
    upsert: false,
  })
  if (error) {
    logger.warn(
      { message: error.message, roomId, objectPath, bucket: CHAT_IMAGE_BUCKET },
      'chat image storage upload failed',
    )
    throw new AppError(
      supabaseFailureDetail('Image upload failed', error.message),
      500,
      'UPLOAD_FAILED_500',
    )
  }
  const { data } = supabaseAdmin.storage.from(CHAT_IMAGE_BUCKET).getPublicUrl(objectPath)
  if (!data.publicUrl) {
    throw new AppError('Image upload failed', 500, 'UPLOAD_FAILED_500')
  }
  return { url: data.publicUrl }
}

export async function createMessage(
  userId: string,
  roomId: string,
  content: string | undefined,
  clientMessageId?: string,
  replyToMessageId?: string,
  imageUrl?: string,
) {
  await assertRoomMember(userId, roomId)
  const normalizedClientMessageId = clientMessageId?.trim() || null
  const replyToId = replyToMessageId?.trim() || null
  const text = content?.trim() ?? ''
  const image = imageUrl?.trim() ?? ''
  if (!text && !image) {
    throw new AppError('Message must include text or an image', 400, 'INVALID_MESSAGE_400')
  }
  if (text && image) {
    throw new AppError('Send text or an image, not both', 400, 'INVALID_MESSAGE_400')
  }
  const storedContent = image ? serializeImageMessageContent(image) : text

  if (replyToId) {
    const target = await db.message.findFirst({
      where: { id: replyToId, roomId, deletedAt: null },
      select: { id: true },
    })
    if (!target) {
      throw new AppError('Reply target not found in this chat', 404, 'CHAT_REPLY_NOT_FOUND_404')
    }
  }

  if (normalizedClientMessageId) {
    const existing = await db.message.findFirst({
      where: {
        roomId,
        clientMessageId: normalizedClientMessageId,
      },
      include: messageWithReplyInclude,
    })
    if (existing) {
      await bumpMemberLastRead(roomId, userId)
      return existing
    }
  }

  try {
    /**
     * Insert + update-last-read must succeed or fail together. Previously a DB
     * error on `bumpMemberLastRead` (e.g. transient pool exhaustion) left the
     * message persisted while the sender's `lastReadAt` diverged, showing the
     * user their own message as "unread". Broadcast + notifications stay
     * outside the transaction — they are fail-open by design.
     */
    const row = await db.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: {
          userId,
          roomId,
          content: storedContent,
          clientMessageId: normalizedClientMessageId,
          replyToId: replyToId || undefined,
        },
        include: messageWithReplyInclude,
      })
      await tx.$executeRaw`
        UPDATE chat_room_members
        SET last_read_at = ${new Date()}
        WHERE room_id = ${roomId}
          AND user_id = ${userId}
      `
      return created
    })
    await safeBroadcastToRoom(roomId, REALTIME_EVENTS.CHAT_INSERT, row)
    // Members' inboxes show the new message straight from this, then refetch to confirm.
    await fanoutChatRoomActivity(roomId, userId, 'message', lastMessageOf(row))
    void notifyChatMessageRecipients(roomId, userId, row).catch((err) => {
      logger.warn({ err, roomId }, 'chat message notifications failed')
    })
    return row
  } catch (error) {
    if (
      normalizedClientMessageId &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await db.message.findFirst({
        where: { roomId, clientMessageId: normalizedClientMessageId },
        include: messageWithReplyInclude,
      })
      if (existing) {
        await bumpMemberLastRead(roomId, userId)
        return existing
      }
    }
    throw error
  }
}

export async function unsendMessage(viewerUserId: string, messageId: string) {
  const msg = await db.message.findUnique({
    where: { id: messageId },
    select: { id: true, userId: true, roomId: true, deletedAt: true },
  })
  if (!msg) throw new AppError('Message not found', 404, 'CHAT_MESSAGE_NOT_FOUND_404')
  await assertRoomMember(viewerUserId, msg.roomId)
  if (msg.userId !== viewerUserId) {
    throw new AppError('Only the sender can unsend this message', 403, 'CHAT_UNSEND_FORBIDDEN_403')
  }
  let didUpdate = false
  if (!msg.deletedAt) {
    await db.message.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), content: '' },
    })
    didUpdate = true
  }
  const updated = await db.message.findUniqueOrThrow({
    where: { id: messageId },
    include: messageWithReplyInclude,
  })
  if (didUpdate) {
    await safeBroadcastToRoom(msg.roomId, REALTIME_EVENTS.CHAT_UPDATE, updated)
    await fanoutChatRoomActivity(msg.roomId, viewerUserId, 'unsent')
  }
  return updated
}

export async function listMyRooms(
  userId: string,
  query: { limit?: number; cursor?: string } = {},
) {
  scheduleMutualFriendDmRoomSync(userId)

  const limit = Math.min(Math.max(query.limit ?? DEFAULT_ROOMS_PAGE_SIZE, 1), 100)
  const cursorRaw = query.cursor?.trim()
  const cursorDecoded = cursorRaw ? decodeRoomListCursor(cursorRaw) : null
  if (cursorRaw && !cursorDecoded) {
    throw new AppError('Invalid cursor', 400, 'INVALID_CURSOR_400')
  }

  /**
   * Newest activity first, the order the inbox shows: a room's last message, or when
   * the viewer joined if nobody has written yet. Ordering by join date instead put a
   * busy old chat on a later page, out of sight, while it kept getting messages.
   * Timestamps are stored as UTC without a zone, hence the `::timestamp` on the cursor.
   */
  type PageRow = { roomId: string; activityAt: Date }
  const pageRows = await db.$queryRaw<PageRow[]>`
    SELECT m.room_id AS "roomId", COALESCE(lm.created_at, m.joined_at) AS "activityAt"
    FROM chat_room_members m
    LEFT JOIN LATERAL (
      SELECT msg.created_at
      FROM messages msg
      WHERE msg.room_id = m.room_id
        AND msg.deleted_at IS NULL
      ORDER BY msg.created_at DESC
      LIMIT 1
    ) lm ON true
    WHERE m.user_id = ${userId}
    ${
      cursorDecoded
        ? Prisma.sql`AND (COALESCE(lm.created_at, m.joined_at), m.room_id) < (${cursorDecoded.at.toISOString()}::timestamp, ${cursorDecoded.roomId})`
        : Prisma.empty
    }
    ORDER BY "activityAt" DESC, m.room_id DESC
    LIMIT ${limit + 1}
  `
  const hasMore = pageRows.length > limit
  const pageRowsShown = hasMore ? pageRows.slice(0, limit) : pageRows
  const pageOrder = new Map(pageRowsShown.map((r, i) => [r.roomId, i]))

  const membershipRows = pageRowsShown.length === 0 ? [] : await db.chatRoomMember.findMany({
    where: { userId, roomId: { in: pageRowsShown.map((r) => r.roomId) } },
    include: {
      room: {
        select: {
          id: true,
          name: true,
          pictureUrl: true,
          isPublic: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { members: true } },
        },
      },
    },
  })
  const memberships = membershipRows.sort(
    (a, b) => (pageOrder.get(a.roomId) ?? 0) - (pageOrder.get(b.roomId) ?? 0),
  )

  const dmRoomIds = [
    ...new Set(
      memberships.filter((m) => m.room.id.startsWith('dm-')).map((m) => m.room.id),
    ),
  ]

  const peerPictureByRoomId = new Map<string, string | null>()
  const peerUsernameByRoomId = new Map<string, string>()
  const peerIsTrainerByRoomId = new Map<string, boolean>()
  if (dmRoomIds.length > 0) {
    const peerMemberships = await db.chatRoomMember.findMany({
      where: {
        roomId: { in: dmRoomIds },
        userId: { not: userId },
      },
      select: {
        roomId: true,
        user: {
          select: {
            username: true,
            name: true,
            type: true,
            documents: profilePictureDocs,
          },
        },
      },
    })
    for (const pm of peerMemberships) {
      const url = pm.user.documents[0]?.fileUrl?.trim() ?? null
      peerPictureByRoomId.set(pm.roomId, url)
      peerUsernameByRoomId.set(pm.roomId, actorDisplayLabel(pm.user))
      peerIsTrainerByRoomId.set(pm.roomId, pm.user.type === 'TRAINER')
    }
  }

  const roomIds = [...new Set(memberships.map((m) => m.room.id))]
  const readThroughByRoomId = new Map<string, Date>()
  if (roomIds.length > 0) {
    type ReadRow = { room_id: string; last_read_at: Date | null; joined_at: Date }
    const readRows = await db.$queryRaw<ReadRow[]>`
      SELECT room_id, last_read_at, joined_at
      FROM chat_room_members
      WHERE user_id = ${userId}
        AND room_id IN (${Prisma.join(roomIds)})
    `
    for (const r of readRows) {
      readThroughByRoomId.set(r.room_id, r.last_read_at ?? r.joined_at)
    }
  }

  /**
   * How many messages from others came after the viewer's read cursor, per room, for
   * the inbox badge. Counted up to UNREAD_COUNT_CAP so a busy community room stays
   * cheap; the app shows "99+" from there.
   */
  const unreadCountByRoomId = new Map<string, number>()
  if (roomIds.length > 0) {
    type UnreadRow = { roomId: string; unread: number }
    const unreadRows = await db.$queryRaw<UnreadRow[]>`
      SELECT m.room_id AS "roomId", u.n AS "unread"
      FROM chat_room_members m
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS n FROM (
          SELECT 1
          FROM messages msg
          WHERE msg.room_id = m.room_id
            AND msg.deleted_at IS NULL
            AND msg.user_id <> m.user_id
            AND msg.created_at > COALESCE(m.last_read_at, m.joined_at)
          LIMIT ${UNREAD_COUNT_CAP}
        ) capped
      ) u
      WHERE m.user_id = ${userId}
        AND m.room_id IN (${Prisma.join(roomIds)})
    `
    for (const r of unreadRows) unreadCountByRoomId.set(r.roomId, r.unread)
  }

  const lastMessageByRoomId = new Map<
    string,
    { text: string; createdAt: string; senderUsername: string; senderUserId: string }
  >()
  if (roomIds.length > 0) {
    type LastMsgRow = {
      roomId: string
      content: string
      createdAt: Date
      userId: string
      username: string | null
      name: string | null
    }
    const lastRows = await db.$queryRaw<LastMsgRow[]>`
      SELECT DISTINCT ON (m.room_id)
        m.room_id AS "roomId",
        m.content AS "content",
        m.created_at AS "createdAt",
        m.user_id AS "userId",
        u.username AS "username",
        u.name AS "name"
      FROM messages m
      INNER JOIN users u ON u.user_id = m.user_id AND u.deleted_at IS NULL
      WHERE m.room_id IN (${Prisma.join(roomIds)})
        AND m.deleted_at IS NULL
      ORDER BY m.room_id, m.created_at DESC
    `
    for (const lm of lastRows) {
      const text = chatMessagePreview(lm.content, 500)
      const senderUsername = lm.username?.trim() || lm.name?.trim() || 'Someone'
      lastMessageByRoomId.set(lm.roomId, {
        text,
        createdAt: lm.createdAt.toISOString(),
        senderUsername,
        senderUserId: lm.userId,
      })
    }
  }

  const items = memberships.map((m) => {
    const isDm = m.room.id.startsWith('dm-')
    const peerProfilePictureUrl = isDm ? peerPictureByRoomId.get(m.room.id) ?? null : null
    const peerUsername = isDm ? peerUsernameByRoomId.get(m.room.id) ?? null : null
    const peerIsTrainer = isDm ? peerIsTrainerByRoomId.get(m.room.id) ?? false : false
    const lastMessage = lastMessageByRoomId.get(m.room.id) ?? null
    const readThrough = readThroughByRoomId.get(m.room.id) ?? m.joinedAt
    const hasUnread = Boolean(
      lastMessage &&
        lastMessage.senderUserId !== userId &&
        new Date(lastMessage.createdAt).getTime() > readThrough.getTime(),
    )
    const unreadCount = hasUnread ? Math.max(1, unreadCountByRoomId.get(m.room.id) ?? 1) : 0
    return { ...m, peerProfilePictureUrl, peerUsername, peerIsTrainer, lastMessage, hasUnread, unreadCount }
  })

  const tail = pageRowsShown[pageRowsShown.length - 1]
  const nextCursor = hasMore && tail ? encodeRoomListCursor(tail.activityAt, tail.roomId) : null

  return { items, hasMore, nextCursor }
}

/** Single SQL count for nav badge — avoids paginating every room on the client. */
export async function countInboxUnreadRooms(userId: string): Promise<number> {
  type Row = { count: number }
  const rows = await db.$queryRaw<Row[]>`
    SELECT COUNT(*)::int AS count
    FROM chat_room_members m
    INNER JOIN LATERAL (
      SELECT msg.user_id AS sender_id, msg.created_at
      FROM messages msg
      WHERE msg.room_id = m.room_id
        AND msg.deleted_at IS NULL
      ORDER BY msg.created_at DESC
      LIMIT 1
    ) last_msg ON true
    WHERE m.user_id = ${userId}
      AND last_msg.sender_id <> ${userId}
      AND last_msg.created_at > COALESCE(m.last_read_at, m.joined_at)
  `
  return rows[0]?.count ?? 0
}

function newGroupRoomId(): string {
  return `grp-${randomUUID()}`
}

function generateJoinCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}

function isMemberGroupRoomId(roomId: string): boolean {
  return roomId !== COMMUNITY_CHAT_ROOM_ID && !roomId.startsWith('dm-')
}

async function allocateUniqueJoinCode(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = generateJoinCode()
    const taken = await db.chatRoom.findFirst({
      where: { joinCode: code },
      select: { id: true },
    })
    if (!taken) return code
  }
  throw new AppError('Could not allocate join code', 500, 'CHAT_JOIN_CODE_ALLOCATE_500')
}

/** Ensures member groups have a 6-digit join code (lazy backfill for legacy rooms). */
async function ensureJoinCodeForGroupRoom(roomId: string): Promise<string | null> {
  if (!isMemberGroupRoomId(roomId)) return null

  const existing = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: { joinCode: true },
  })
  if (existing?.joinCode) return existing.joinCode

  for (let attempt = 0; attempt < 8; attempt++) {
    const code = generateJoinCode()
    try {
      const { count } = await db.chatRoom.updateMany({
        where: { id: roomId, joinCode: null },
        data: { joinCode: code },
      })
      if (count === 1) return code
      const again = await db.chatRoom.findUnique({
        where: { id: roomId },
        select: { joinCode: true },
      })
      if (again?.joinCode) return again.joinCode
    } catch (e) {
      const errCode = (e as { code?: unknown } | null)?.code
      if (errCode === 'P2002') continue
      throw e
    }
  }

  const row = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: { joinCode: true },
  })
  return row?.joinCode ?? null
}

export async function createRoom(
  userId: string,
  input: { id?: string; name: string; isPublic: boolean },
) {
  const roomId = input.id?.trim() || newGroupRoomId()

  const existingBeforeCreate = await db.chatRoom.findUnique({
    where: { id: roomId },
    include: {
      members: {
        where: { userId },
        select: { role: true, joinedAt: true },
      },
      _count: { select: { members: true } },
    },
  })
  if (existingBeforeCreate) {
    const alreadyMember = existingBeforeCreate.members.length > 0
    if (!alreadyMember && !existingBeforeCreate.isPublic) {
      throw new AppError(
        'This room is private. Ask a group admin for an invite.',
        403,
        'CHAT_ROOM_PRIVATE_403',
      )
    }
    if (!alreadyMember) {
      await db.chatRoomMember.upsert({
        where: { roomId_userId: { roomId, userId } },
        update: {},
        create: { roomId, userId, role: 'MEMBER' },
      })
      await fanoutChatRoomActivity(roomId, userId, 'joined')
    }
    return existingBeforeCreate
  }

  const joinCode = await allocateUniqueJoinCode()

  try {
    const room = await db.chatRoom.create({
      data: {
        id: roomId,
        name: input.name,
        isPublic: input.isPublic,
        inviteToken: randomUUID(),
        joinCode,
        createdByUserId: userId,
        members: {
          create: {
            userId,
            role: 'MODERATOR',
          },
        },
      },
      include: {
        members: {
          where: { userId },
          select: { role: true, joinedAt: true },
        },
        _count: { select: { members: true } },
      },
    })
    await fanoutChatRoomActivity(room.id, userId, 'joined')
    return room
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code
    if (code !== 'P2002') {
      throw e
    }

    const existing = await db.chatRoom.findUnique({
      where: { id: roomId },
      include: {
        members: {
          where: { userId },
          select: { role: true, joinedAt: true },
        },
        _count: { select: { members: true } },
      },
    })
    if (!existing) throw new AppError('Chat room not found', 404, 'CHAT_ROOM_NOT_FOUND_404')

    const alreadyMember = existing.members.length > 0
    if (!alreadyMember && !existing.isPublic) {
      throw new AppError(
        'This room is private. Ask a group admin for an invite.',
        403,
        'CHAT_ROOM_PRIVATE_403',
      )
    }
    if (!alreadyMember) {
      await db.chatRoomMember.upsert({
        where: { roomId_userId: { roomId, userId } },
        update: {},
        create: { roomId, userId, role: 'MEMBER' },
      })
      await fanoutChatRoomActivity(roomId, userId, 'joined')
    }
    return existing
  }
}

export async function joinRoom(userId: string, roomId: string) {
  const room = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: { id: true, isPublic: true },
  })
  if (!room) throw new AppError('Chat room not found', 404, 'CHAT_ROOM_NOT_FOUND_404')
  if (!room.isPublic) {
    throw new AppError('This room is private. Use your invite link from a member.', 403, 'CHAT_ROOM_PRIVATE_403')
  }
  await db.chatRoomMember.upsert({
    where: { roomId_userId: { roomId, userId } },
    update: {},
    create: { roomId, userId, role: 'MEMBER' },
  })
  await notifyChatRoomMembership(userId, roomId, 'joined', userId)
  await fanoutChatRoomActivity(roomId, userId, 'joined')
  return { joined: true }
}

/** Public metadata for invite bridge pages (no auth). */
export async function getInvitePreview(token: string) {
  const normalized = token.trim().toLowerCase()

  const room = await db.chatRoom.findFirst({
    where: { inviteToken: normalized },
    select: {
      id: true,
      name: true,
      pictureUrl: true,
      _count: { select: { members: true } },
    },
  })
  if (!room) {
    throw new AppError('Invalid invite link', 404, 'CHAT_INVITE_INVALID_404')
  }
  if (room.id === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('Open the community chat from your chat list.', 400, 'CHAT_INVITE_COMMUNITY_400')
  }
  if (room.id.startsWith('dm-')) {
    throw new AppError('Direct chats cannot use group invite links.', 400, 'CHAT_INVITE_DM_400')
  }

  return {
    name: room.name,
    pictureUrl: room.pictureUrl?.trim() ?? null,
    memberCount: room._count.members,
  }
}

export async function joinRoomByInviteToken(userId: string, token: string) {
  const normalized = token.trim().toLowerCase()

  const room = await db.chatRoom.findFirst({
    where: { inviteToken: normalized },
    select: { id: true, inviteToken: true },
  })
  if (!room?.inviteToken) {
    throw new AppError('Invalid invite link', 404, 'CHAT_INVITE_INVALID_404')
  }
  if (room.id === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('Open the community chat from your chat list.', 400, 'CHAT_INVITE_COMMUNITY_400')
  }
  if (room.id.startsWith('dm-')) {
    throw new AppError('Direct chats cannot use group invite links.', 400, 'CHAT_INVITE_DM_400')
  }

  await db.chatRoomMember.upsert({
    where: { roomId_userId: { roomId: room.id, userId } },
    update: {},
    create: { roomId: room.id, userId, role: 'MEMBER' },
  })
  await notifyChatRoomMembership(userId, room.id, 'joined', userId)
  await fanoutChatRoomActivity(room.id, userId, 'joined')
  return { roomId: room.id, joined: true as const }
}

export async function joinRoomByJoinCode(userId: string, code: string) {
  const normalized = code.trim()

  const room = await db.chatRoom.findFirst({
    where: { joinCode: normalized },
    select: { id: true, joinCode: true },
  })
  if (!room?.joinCode) {
    throw new AppError('Invalid join code', 404, 'CHAT_JOIN_CODE_INVALID_404')
  }
  if (room.id === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('Open the community chat from your chat list.', 400, 'CHAT_INVITE_COMMUNITY_400')
  }
  if (room.id.startsWith('dm-')) {
    throw new AppError('Direct chats cannot use group join codes.', 400, 'CHAT_INVITE_DM_400')
  }

  await db.chatRoomMember.upsert({
    where: { roomId_userId: { roomId: room.id, userId } },
    update: {},
    create: { roomId: room.id, userId, role: 'MEMBER' },
  })
  await notifyChatRoomMembership(userId, room.id, 'joined', userId)
  await fanoutChatRoomActivity(room.id, userId, 'joined')
  return { roomId: room.id, joined: true as const }
}

function assertMemberGroupRoom(roomId: string): void {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('You cannot change invites for the community chat.', 403, 'CHAT_COMMUNITY_INVITE_FORBIDDEN_403')
  }
  if (roomId.startsWith('dm-')) {
    throw new AppError('Direct chats do not have invite links or join codes.', 400, 'CHAT_DM_INVITE_INVALID_400')
  }
}

/** Group admin — issues a new 6-digit code; the previous code stops working. */
export async function regenerateGroupJoinCode(adminUserId: string, roomId: string) {
  assertMemberGroupRoom(roomId)
  await assertRoomModerator(adminUserId, roomId)

  for (let attempt = 0; attempt < 8; attempt++) {
    const joinCode = await allocateUniqueJoinCode()
    try {
      await db.chatRoom.update({
        where: { id: roomId },
        data: { joinCode },
        select: { id: true },
      })
      return { joinCode }
    } catch (e) {
      const errCode = (e as { code?: unknown } | null)?.code
      if (errCode === 'P2002') continue
      throw e
    }
  }
  throw new AppError('Could not regenerate join code', 500, 'CHAT_JOIN_CODE_REGENERATE_500')
}

/** Group admin — issues a new invite link token; the previous link stops working. */
export async function regenerateGroupInviteToken(adminUserId: string, roomId: string) {
  assertMemberGroupRoom(roomId)
  await assertRoomModerator(adminUserId, roomId)

  const inviteToken = randomUUID()
  await db.chatRoom.update({
    where: { id: roomId },
    data: { inviteToken },
    select: { id: true },
  })
  return { inviteToken }
}

/** Discover public groups by name (excludes DMs and community room). */
export async function searchPublicRooms(userId: string, query: string, limit: number) {
  const q = query.trim()
  if (q.length < 2) {
    return []
  }

  const rows = await db.chatRoom.findMany({
    where: {
      isPublic: true,
      NOT: [{ id: COMMUNITY_CHAT_ROOM_ID }, { id: { startsWith: 'dm-' } }],
      name: { contains: q, mode: 'insensitive' },
    },
    take: limit,
    orderBy: [{ members: { _count: 'desc' } }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      pictureUrl: true,
      createdByUser: {
        select: {
          username: true,
          name: true,
        },
      },
      _count: { select: { members: true } },
      members: {
        where: { userId },
        select: { userId: true },
      },
    },
  })

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    pictureUrl: row.pictureUrl?.trim() ?? null,
    memberCount: row._count.members,
    isMember: row.members.length > 0,
    creatorLabel: row.createdByUser ? actorDisplayLabel(row.createdByUser) : null,
  }))
}

function directRoomIdFor(userIdA: string, userIdB: string) {
  const [a, b] = [userIdA.toLowerCase(), userIdB.toLowerCase()].sort()
  return `dm-${a}-${b}`
}

function roomIncludeForViewer(viewerId: string) {
  return {
    members: {
      where: { userId: viewerId },
      select: { role: true as const, joinedAt: true },
    },
    _count: { select: { members: true } },
  }
}

type DirectRoomRow = {
  id: string
  name: string
  pictureUrl: string | null
  isPublic: boolean
  createdAt: Date
  updatedAt: Date
  createdByUserId: string | null
  inviteToken?: string | null
  members: { role: string; joinedAt: Date }[]
  _count: { members: number }
}

/** Viewer-facing payload for DM create/open — includes peer handle + avatar for chat headers. */
async function enrichDirectRoomForViewer(viewerId: string, room: DirectRoomRow) {
  const peerMember = await db.chatRoomMember.findFirst({
    where: { roomId: room.id, userId: { not: viewerId } },
    select: {
      user: {
        select: {
          username: true,
          name: true,
          type: true,
          documents: profilePictureDocs,
        },
      },
    },
  })

  const peerUsername = peerMember ? actorDisplayLabel(peerMember.user) : null
  const peerProfilePictureUrl = peerMember?.user.documents[0]?.fileUrl?.trim() ?? null
  const peerIsTrainer = peerMember?.user.type === 'TRAINER'

  return {
    id: room.id,
    name: room.name,
    pictureUrl: room.pictureUrl?.trim() ?? null,
    inviteToken: room.inviteToken ?? null,
    isPublic: room.isPublic,
    createdByUserId: room.createdByUserId,
    createdAt: room.createdAt.toISOString(),
    updatedAt: room.updatedAt.toISOString(),
    members: room.members.map((m) => ({
      role: m.role,
      joinedAt: m.joinedAt.toISOString(),
    })),
    _count: room._count,
    peerUsername,
    peerProfilePictureUrl,
    peerIsTrainer,
  }
}

/** Open DM with any existing user — no follow requirement (caller routes enforce auth + verified email). */
export async function ensureFriendDirectRoom(viewerId: string, peerUserId: string) {
  if (viewerId === peerUserId) {
    throw new AppError('Cannot open a chat with yourself', 400, 'CHAT_PEER_INVALID_400')
  }
  const peer = await db.user.findFirst({
    where: { userId: peerUserId, deletedAt: null },
    select: { userId: true, username: true, name: true },
  })
  if (!peer) throw new AppError('User not found', 404, 'TARGET_USER_NOT_FOUND_404')

  const roomId = directRoomIdFor(viewerId, peerUserId)
  const displayName = peer.username?.trim() || peer.name?.trim() || 'Friend'
  const roomTitle = `DM · ${displayName}`.slice(0, 120)

  const existing = await db.chatRoom.findUnique({
    where: { id: roomId },
    include: roomIncludeForViewer(viewerId),
  })

  if (existing) {
    await db.chatRoomMember.upsert({
      where: { roomId_userId: { roomId, userId: viewerId } },
      update: {},
      create: { roomId, userId: viewerId, role: 'MEMBER' },
    })
    await db.chatRoomMember.upsert({
      where: { roomId_userId: { roomId, userId: peerUserId } },
      update: {},
      create: { roomId, userId: peerUserId, role: 'MEMBER' },
    })
    const row = await db.chatRoom.findUniqueOrThrow({
      where: { id: roomId },
      include: roomIncludeForViewer(viewerId),
    })
    return enrichDirectRoomForViewer(viewerId, row)
  }

  try {
    const row = await db.chatRoom.create({
      data: {
        id: roomId,
        name: roomTitle,
        isPublic: false,
        createdByUserId: viewerId,
        members: {
          create: [
            { userId: viewerId, role: 'MEMBER' },
            { userId: peerUserId, role: 'MEMBER' },
          ],
        },
      },
      include: roomIncludeForViewer(viewerId),
    })
    return enrichDirectRoomForViewer(viewerId, row)
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code
    if (code !== 'P2002') throw e
    await db.chatRoomMember.upsert({
      where: { roomId_userId: { roomId, userId: viewerId } },
      update: {},
      create: { roomId, userId: viewerId, role: 'MEMBER' },
    })
    await db.chatRoomMember.upsert({
      where: { roomId_userId: { roomId, userId: peerUserId } },
      update: {},
      create: { roomId, userId: peerUserId, role: 'MEMBER' },
    })
    const row = await db.chatRoom.findUniqueOrThrow({
      where: { id: roomId },
      include: roomIncludeForViewer(viewerId),
    })
    return enrichDirectRoomForViewer(viewerId, row)
  }
}

async function syncMutualFriendDmRoomsIfNeeded(viewerId: string): Promise<void> {
  const mutualPeerIds = await listMutualFriendPeerIds(viewerId)
  if (mutualPeerIds.length === 0) return
  const existingDmRows = await db.chatRoomMember.findMany({
    where: {
      userId: viewerId,
      room: { id: { startsWith: 'dm-' } },
    },
    select: { roomId: true },
  })
  const existingIds = new Set(existingDmRows.map((r) => r.roomId))
  const toCreate = mutualPeerIds.filter((peerId) => {
    const rid = directRoomIdFor(viewerId, peerId)
    return !existingIds.has(rid)
  })
  await Promise.all(
    toCreate.map((peerId) =>
      ensureFriendDirectRoom(viewerId, peerId).catch(() => undefined),
    ),
  )
}

export async function inviteMember(userId: string, roomId: string, memberUserId: string) {
  await assertRoomModerator(userId, roomId)
  const room = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: { id: true },
  })
  if (!room) throw new AppError('Chat room not found', 404, 'CHAT_ROOM_NOT_FOUND_404')

  const userExists = await db.user.findUnique({
    where: { userId: memberUserId },
    select: { userId: true },
  })
  if (!userExists) throw new AppError('Target user not found', 404, 'TARGET_USER_NOT_FOUND_404')

  const friends = await areMutualFriends(userId, memberUserId)
  if (!friends) {
    throw new AppError(
      'You can only add mutual friends to this group.',
      403,
      'CHAT_INVITE_FRIENDS_ONLY_403',
    )
  }

  await db.chatRoomMember.upsert({
    where: { roomId_userId: { roomId, userId: memberUserId } },
    update: {},
    create: { roomId, userId: memberUserId, role: 'MEMBER' },
  })
  await notifyChatRoomMembership(memberUserId, roomId, 'joined', userId)
  await fanoutChatRoomActivity(roomId, userId, 'joined')
  return { invited: true }
}

export async function removeMember(
  adminUserId: string,
  roomId: string,
  memberUserId: string,
) {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('You cannot remove members from the community chat.', 403, 'CHAT_COMMUNITY_KICK_FORBIDDEN_403')
  }
  if (roomId.startsWith('dm-')) {
    throw new AppError('Direct chats cannot remove members.', 400, 'CHAT_DM_KICK_INVALID_400')
  }
  await assertRoomModerator(adminUserId, roomId)
  if (adminUserId === memberUserId) {
    throw new AppError('Use leave group to remove yourself.', 400, 'CHAT_KICK_SELF_400')
  }

  const target = await db.chatRoomMember.findUnique({
    where: { roomId_userId: { roomId, userId: memberUserId } },
    select: { role: true },
  })
  if (!target) {
    throw new AppError('That user is not in this group.', 404, 'CHAT_MEMBER_NOT_FOUND_404')
  }
  if (target.role === 'MODERATOR') {
    throw new AppError('You cannot remove another group admin.', 403, 'CHAT_KICK_ADMIN_FORBIDDEN_403')
  }

  await db.chatRoomMember.delete({
    where: { roomId_userId: { roomId, userId: memberUserId } },
  })
  await notifyChatRoomMembership(memberUserId, roomId, 'removed', adminUserId)
  await fanoutChatRoomActivity(roomId, adminUserId, 'removed')
  return { removed: true as const }
}

export async function leaveRoom(viewerUserId: string, roomId: string) {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('You cannot leave the Fitora community chat.', 403, 'CHAT_COMMUNITY_LEAVE_FORBIDDEN_403')
  }
  await assertRoomMember(viewerUserId, roomId)
  await db.chatRoomMember.delete({
    where: { roomId_userId: { roomId, userId: viewerUserId } },
  })
  await notifyChatRoomMembership(viewerUserId, roomId, 'left', viewerUserId)
  await fanoutChatRoomActivity(roomId, viewerUserId, 'left')
  return { left: true as const }
}

export async function deleteGroupRoom(viewerUserId: string, roomId: string) {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('The Fitora community chat cannot be deleted.', 403, 'CHAT_COMMUNITY_DELETE_FORBIDDEN_403')
  }
  if (roomId.startsWith('dm-')) {
    throw new AppError('Direct chats cannot be deleted as a group.', 400, 'CHAT_DM_DELETE_GROUP_INVALID_400')
  }
  await assertRoomModerator(viewerUserId, roomId)
  await fanoutChatRoomActivity(roomId, viewerUserId, 'removed')
  await db.chatRoom.delete({ where: { id: roomId } })
  return { deleted: true as const }
}

export async function getRoomDetail(viewerUserId: string, roomId: string) {
  await assertRoomMember(viewerUserId, roomId)
  const room = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: {
      id: true,
      name: true,
      pictureUrl: true,
      inviteToken: true,
      joinCode: true,
      isPublic: true,
      createdAt: true,
      updatedAt: true,
      createdByUserId: true,
      _count: { select: { members: true } },
    },
  })
  if (!room) throw new AppError('Chat room not found', 404, 'CHAT_ROOM_NOT_FOUND_404')

  const viewerMembership = await db.chatRoomMember.findUnique({
    where: { roomId_userId: { roomId, userId: viewerUserId } },
    select: { role: true, joinedAt: true },
  })

  const isDmEarly = roomId.startsWith('dm-')
  const isCommunityEarly = roomId === COMMUNITY_CHAT_ROOM_ID
  const isGroupModerator = viewerMembership?.role === 'MODERATOR'
  /** Public groups: any member may share. Private groups: admins only (WhatsApp-style). */
  const canSeeGroupInvites =
    !isDmEarly && !isCommunityEarly && (room.isPublic || isGroupModerator)
  const joinCodeOut = canSeeGroupInvites
    ? room.joinCode ?? (await ensureJoinCodeForGroupRoom(roomId))
    : null
  const memberTake = Math.min(room._count.members, 60)
  const memberRows =
    memberTake === 0
      ? []
      : await db.chatRoomMember.findMany({
          where: { roomId },
          take: memberTake,
          orderBy: { joinedAt: 'asc' },
          select: {
            role: true,
            joinedAt: true,
            userId: true,
            user: {
              select: {
                userId: true,
                username: true,
                name: true,
                type: true,
                documents: profilePictureDocs,
              },
            },
          },
        })

  const memberList = memberRows.map((row) => ({
    userId: row.userId,
    role: row.role,
    joinedAt: row.joinedAt.toISOString(),
    username: row.user.username,
    name: row.user.name,
    profilePictureUrl: row.user.documents[0]?.fileUrl?.trim() ?? null,
    type: row.user.type,
  }))

  const isDm = roomId.startsWith('dm-')
  const isCommunity = roomId === COMMUNITY_CHAT_ROOM_ID
  const inviteTokenOut =
    canSeeGroupInvites && room.inviteToken ? room.inviteToken : null
  const peerMember = isDm
    ? memberList.find((m) => m.userId !== viewerUserId)
    : undefined

  return {
    room: {
      id: room.id,
      name: room.name,
      peerUsername: peerMember
        ? peerMember.username?.trim() || peerMember.name?.trim() || null
        : null,
      peerProfilePictureUrl: peerMember?.profilePictureUrl ?? null,
      peerIsTrainer: peerMember ? peerMember.type === 'TRAINER' : false,
      pictureUrl: room.pictureUrl?.trim() ?? null,
      inviteToken: inviteTokenOut,
      joinCode: joinCodeOut,
      isPublic: room.isPublic,
      memberCount: room._count.members,
      createdAt: room.createdAt.toISOString(),
      updatedAt: room.updatedAt.toISOString(),
      createdByUserId: room.createdByUserId,
      yourRole: viewerMembership?.role ?? 'MEMBER',
      yourJoinedAt: viewerMembership?.joinedAt?.toISOString() ?? null,
    },
    members: memberList,
    capabilities: {
      canLeave: !isCommunity,
      canUpdatePicture: !isDm && !isCommunity,
      canUpdateName:
        viewerMembership?.role === 'MODERATOR' && !isDm && !isCommunity,
      canShareInviteLink: canSeeGroupInvites && Boolean(inviteTokenOut || joinCodeOut),
      canInviteFriends:
        viewerMembership?.role === 'MODERATOR' && !isDm && !isCommunity,
      canRemoveMembers:
        viewerMembership?.role === 'MODERATOR' && !isDm && !isCommunity,
      canDeleteGroup:
        viewerMembership?.role === 'MODERATOR' && !isDm && !isCommunity,
    },
  }
}

export async function updateGroupRoomName(
  viewerUserId: string,
  roomId: string,
  name: string,
) {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('You cannot rename the community chat.', 403, 'CHAT_COMMUNITY_RENAME_FORBIDDEN_403')
  }
  if (roomId.startsWith('dm-')) {
    throw new AppError('Direct chats cannot be renamed.', 400, 'CHAT_DM_RENAME_INVALID_400')
  }
  await assertRoomModerator(viewerUserId, roomId)
  const trimmed = name.trim()
  if (!trimmed) {
    throw new AppError('Group name is required', 400, 'CHAT_GROUP_NAME_REQUIRED_400')
  }
  const room = await db.chatRoom.update({
    where: { id: roomId },
    data: { name: trimmed },
    select: { id: true, name: true },
  })
  await fanoutChatRoomActivity(roomId, viewerUserId, 'updated')
  return room
}

export async function uploadGroupRoomPicture(viewerUserId: string, roomId: string, file: UploadedFile) {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('You cannot change the community chat photo.', 403, 'CHAT_COMMUNITY_PHOTO_FORBIDDEN_403')
  }
  if (roomId.startsWith('dm-')) {
    throw new AppError('Direct chats cannot have a group photo.', 400, 'CHAT_NOT_GROUP_PHOTO_400')
  }
  await assertRoomMember(viewerUserId, roomId)
  const { publicUrl } = await uploadToStorage(file.buffer, 'PROFILE_PICTURE')
  const url = publicUrl?.trim()
  if (!url) {
    throw new AppError('Upload did not yield a usable image URL.', 500, 'UPLOAD_UNEXPECTED_500')
  }
  await db.chatRoom.update({
    where: { id: roomId },
    data: { pictureUrl: url },
  })
  return { pictureUrl: url }
}
