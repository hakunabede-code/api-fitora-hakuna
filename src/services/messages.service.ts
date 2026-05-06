import { AppError } from '../errors/AppError.js'
import { db } from '../repositories/base.repository.js'
import { Prisma } from '@prisma/client'
import { areMutualFriends } from './follows.service.js'

const messageUserSelect = {
  userId: true,
  username: true,
  name: true,
  type: true,
} as const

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
    throw new AppError('Only room moderators can invite members', 403, 'CHAT_ROOM_MODERATOR_REQUIRED_403')
  }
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
    include: {
      user: { select: messageUserSelect },
    },
  })
  return rows.reverse()
}

export async function createMessage(
  userId: string,
  roomId: string,
  content: string,
  clientMessageId?: string,
) {
  await assertRoomMember(userId, roomId)
  const normalizedClientMessageId = clientMessageId?.trim() || null

  if (normalizedClientMessageId) {
    const existing = await db.message.findFirst({
      where: {
        roomId,
        clientMessageId: normalizedClientMessageId,
      },
      include: {
        user: { select: messageUserSelect },
      },
    })
    if (existing) return existing
  }

  try {
    const row = await db.message.create({
      data: { userId, roomId, content, clientMessageId: normalizedClientMessageId },
      include: {
        user: { select: messageUserSelect },
      },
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
        include: {
          user: { select: messageUserSelect },
        },
      })
      if (existing) return existing
    }
    throw error
  }
}

export async function listMyRooms(userId: string) {
  return db.chatRoomMember.findMany({
    where: { userId },
    orderBy: { joinedAt: 'asc' },
    include: {
      room: {
        select: {
          id: true,
          name: true,
          isPublic: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { members: true } },
        },
      },
    },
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
        'This room is private. Ask a moderator for an invite.',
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
    }
    return existingBeforeCreate
  }

  try {
    const room = await db.chatRoom.create({
      data: {
        id: input.id,
        name: input.name,
        isPublic: input.isPublic,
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
        'This room is private. Ask a moderator for an invite.',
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
    throw new AppError('This room is private. Ask a moderator for an invite.', 403, 'CHAT_ROOM_PRIVATE_403')
  }
  await db.chatRoomMember.upsert({
    where: { roomId_userId: { roomId, userId } },
    update: {},
    create: { roomId, userId, role: 'MEMBER' },
  })
  return { joined: true }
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

export async function ensureFriendDirectRoom(viewerId: string, peerUserId: string) {
  if (viewerId === peerUserId) {
    throw new AppError('Cannot open a chat with yourself', 400, 'CHAT_PEER_INVALID_400')
  }
  const peer = await db.user.findFirst({
    where: { userId: peerUserId, deletedAt: null },
    select: { userId: true, username: true, name: true },
  })
  if (!peer) throw new AppError('User not found', 404, 'TARGET_USER_NOT_FOUND_404')

  const friends = await areMutualFriends(viewerId, peerUserId)
  if (!friends) {
    throw new AppError('You can only message mutual friends (follow each other).', 403, 'CHAT_FRIENDS_ONLY_403')
  }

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

export async function inviteMember(userId: string, roomId: string, memberUserId: string) {
  await assertRoomModerator(userId, roomId)
  const room = await db.chatRoom.findUnique({
    where: { id: roomId },
    select: { id: true, isPublic: true },
  })
  if (!room) throw new AppError('Chat room not found', 404, 'CHAT_ROOM_NOT_FOUND_404')

  const userExists = await db.user.findUnique({
    where: { userId: memberUserId },
    select: { userId: true },
  })
  if (!userExists) throw new AppError('Target user not found', 404, 'TARGET_USER_NOT_FOUND_404')

  if (!room.isPublic) {
    const friends = await areMutualFriends(userId, memberUserId)
    if (!friends) {
      throw new AppError('You can only invite mutual friends to a private room.', 403, 'CHAT_INVITE_FRIENDS_ONLY_403')
    }
  }

  await db.chatRoomMember.upsert({
    where: { roomId_userId: { roomId, userId: memberUserId } },
    update: {},
    create: { roomId, userId: memberUserId, role: 'MEMBER' },
  })
  return { invited: true }
}
