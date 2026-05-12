import { randomUUID } from 'node:crypto'
import { AppError } from '../errors/AppError.js'
import { db } from '../repositories/base.repository.js'
import { Prisma } from '@prisma/client'
import { profilePictureDocs } from './auth/userPayload.js'
import { areMutualFriends, listMutualFriendPeerIds } from './follows.service.js'
import { uploadToStorage } from './storage/storage.service.js'
import type { UploadedFile } from '../types/context.js'
import { supabase } from '../config/supabase.js'
import { REALTIME_EVENTS } from '../constants/realtime-events.js'

export const COMMUNITY_CHAT_ROOM_ID = 'fitora-community'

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

async function safeBroadcastToRoom(
  roomId: string,
  event: typeof REALTIME_EVENTS.CHAT_INSERT | typeof REALTIME_EVENTS.CHAT_UPDATE | typeof REALTIME_EVENTS.CHAT_DELETE,
  payload: unknown,
): Promise<void> {
  try {
    await supabase.channel(`chat:room:${roomId}`).send({
      type: 'broadcast',
      event,
      payload,
    })
  } catch {
    // Realtime failures should not fail message write operations.
  }
}

async function safeBroadcastUserEvent(
  userId: string,
  event: string,
  payload: unknown,
): Promise<void> {
  try {
    await supabase.channel(`user-events:${userId}`).send({
      type: 'broadcast',
      event,
      payload,
    })
  } catch {
    // Ignore realtime failures for user-event fanout.
  }
}

async function fanoutChatRoomActivity(roomId: string, actorUserId: string): Promise<void> {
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
      .map((uid) =>
        safeBroadcastUserEvent(uid, REALTIME_EVENTS.CHAT_ROOM_ACTIVITY, {
          roomId,
          actorUserId,
          at: new Date().toISOString(),
        }),
      ),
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
async function bumpMemberLastRead(roomId: string, userId: string): Promise<void> {
  const now = new Date()
  await db.$executeRaw`
    UPDATE chat_room_members
    SET last_read_at = ${now}
    WHERE room_id = ${roomId}
      AND user_id = ${userId}
  `
}

export async function markRoomRead(viewerUserId: string, roomId: string) {
  await assertRoomMember(viewerUserId, roomId)
  await bumpMemberLastRead(roomId, viewerUserId)
  return { ok: true as const }
}

export async function listMessages(userId: string, roomId: string, limit: number) {
  const room = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: { id: true },
  })
  if (!room) throw new AppError('Chat room not found', 404, 'CHAT_ROOM_NOT_FOUND_404')
  await assertRoomMember(userId, roomId)

  const rows = await db.message.findMany({
    where: { roomId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: messageWithReplyInclude,
  })
  return rows.reverse()
}

export async function createMessage(
  userId: string,
  roomId: string,
  content: string,
  clientMessageId?: string,
  replyToMessageId?: string,
) {
  await assertRoomMember(userId, roomId)
  const normalizedClientMessageId = clientMessageId?.trim() || null
  const replyToId = replyToMessageId?.trim() || null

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
    const row = await db.message.create({
      data: {
        userId,
        roomId,
        content,
        clientMessageId: normalizedClientMessageId,
        replyToId: replyToId || undefined,
      },
      include: messageWithReplyInclude,
    })
    await bumpMemberLastRead(roomId, userId)
    await safeBroadcastToRoom(roomId, REALTIME_EVENTS.CHAT_INSERT, row)
    await fanoutChatRoomActivity(roomId, userId)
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
    await fanoutChatRoomActivity(msg.roomId, viewerUserId)
  }
  return updated
}

export async function listMyRooms(userId: string) {
  await syncMutualFriendDmRoomsIfNeeded(userId)

  const memberships = await db.chatRoomMember.findMany({
    where: { userId },
    orderBy: { joinedAt: 'asc' },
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

  const dmRoomIds = [
    ...new Set(
      memberships.filter((m) => m.room.id.startsWith('dm-')).map((m) => m.room.id),
    ),
  ]

  const peerPictureByRoomId = new Map<string, string | null>()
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
            documents: profilePictureDocs,
          },
        },
      },
    })
    for (const pm of peerMemberships) {
      const url = pm.user.documents[0]?.fileUrl?.trim() ?? null
      peerPictureByRoomId.set(pm.roomId, url)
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
      const raw = lm.content.trim().replace(/\s+/g, ' ')
      const text = raw.length > 500 ? `${raw.slice(0, 497)}…` : raw
      const senderUsername = lm.username?.trim() || lm.name?.trim() || 'Someone'
      lastMessageByRoomId.set(lm.roomId, {
        text,
        createdAt: lm.createdAt.toISOString(),
        senderUsername,
        senderUserId: lm.userId,
      })
    }
  }

  return memberships.map((m) => {
    const isDm = m.room.id.startsWith('dm-')
    const peerProfilePictureUrl = isDm ? peerPictureByRoomId.get(m.room.id) ?? null : null
    const lastMessage = lastMessageByRoomId.get(m.room.id) ?? null
    const readThrough = readThroughByRoomId.get(m.room.id) ?? m.joinedAt
    const hasUnread = Boolean(
      lastMessage &&
        lastMessage.senderUserId !== userId &&
        new Date(lastMessage.createdAt).getTime() > readThrough.getTime(),
    )
    return { ...m, peerProfilePictureUrl, lastMessage, hasUnread }
  })
}

export async function createRoom(userId: string, input: { id: string; name: string; isPublic: boolean }) {
  const existingBeforeCreate = await db.chatRoom.findUnique({
    where: { id: input.id },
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
        where: { roomId_userId: { roomId: input.id, userId } },
        update: {},
        create: { roomId: input.id, userId, role: 'MEMBER' },
      })
      await fanoutChatRoomActivity(input.id, userId)
    }
    return existingBeforeCreate
  }

  try {
    const room = await db.chatRoom.create({
      data: {
        id: input.id,
        name: input.name,
        isPublic: input.isPublic,
        inviteToken: randomUUID(),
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
    await fanoutChatRoomActivity(room.id, userId)
    return room
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code
    if (code !== 'P2002') {
      throw e
    }

    const existing = await db.chatRoom.findUnique({
      where: { id: input.id },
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
        where: { roomId_userId: { roomId: input.id, userId } },
        update: {},
        create: { roomId: input.id, userId, role: 'MEMBER' },
      })
      await fanoutChatRoomActivity(input.id, userId)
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
  await fanoutChatRoomActivity(roomId, userId)
  return { joined: true }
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
  await fanoutChatRoomActivity(room.id, userId)
  return { roomId: room.id, joined: true as const }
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
    return db.chatRoom.findUniqueOrThrow({
      where: { id: roomId },
      include: roomIncludeForViewer(viewerId),
    })
  }

  try {
    return await db.chatRoom.create({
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
    return db.chatRoom.findUniqueOrThrow({
      where: { id: roomId },
      include: roomIncludeForViewer(viewerId),
    })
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
  for (const peerId of mutualPeerIds) {
    const rid = directRoomIdFor(viewerId, peerId)
    if (existingIds.has(rid)) continue
    await ensureFriendDirectRoom(viewerId, peerId).catch(() => undefined)
    existingIds.add(rid)
  }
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
  await fanoutChatRoomActivity(roomId, userId)
  return { invited: true }
}

export async function leaveRoom(viewerUserId: string, roomId: string) {
  if (roomId === COMMUNITY_CHAT_ROOM_ID) {
    throw new AppError('You cannot leave the Fitora community chat.', 403, 'CHAT_COMMUNITY_LEAVE_FORBIDDEN_403')
  }
  await assertRoomMember(viewerUserId, roomId)
  await db.chatRoomMember.delete({
    where: { roomId_userId: { roomId, userId: viewerUserId } },
  })
  await fanoutChatRoomActivity(roomId, viewerUserId)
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
  await fanoutChatRoomActivity(roomId, viewerUserId)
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
  }))

  const isDm = roomId.startsWith('dm-')
  const isCommunity = roomId === COMMUNITY_CHAT_ROOM_ID
  const inviteTokenOut =
    !isDm && !isCommunity && room.inviteToken ? room.inviteToken : null

  return {
    room: {
      id: room.id,
      name: room.name,
      pictureUrl: room.pictureUrl?.trim() ?? null,
      inviteToken: inviteTokenOut,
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
      canShareInviteLink: Boolean(inviteTokenOut),
      canInviteFriends:
        viewerMembership?.role === 'MODERATOR' && !isDm && !isCommunity,
      canDeleteGroup:
        viewerMembership?.role === 'MODERATOR' && !isDm && !isCommunity,
    },
  }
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
