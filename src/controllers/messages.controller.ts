import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as messagesService from '../services/messages.service.js'

export const listMessages = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { roomId: string; limit: number; before?: string }
  const { items, hasMore } = await messagesService.listMessages(
    user.userId,
    q.roomId,
    q.limit,
    q.before,
  )
  return response(c, 200, 'Messages retrieved successfully', { items, hasMore })
}

export const createMessage = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as {
    roomId: string
    content?: string
    imageUrl?: string
    clientMessageId?: string
    replyToMessageId?: string
  }
  const row = await messagesService.createMessage(
    user.userId,
    body.roomId,
    body.content,
    body.clientMessageId,
    body.replyToMessageId,
    body.imageUrl,
  )
  return response(c, 201, 'Message sent', row)
}

export const uploadChatImage = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const file = c.get('uploadedFile')
  const row = await messagesService.uploadChatImage(user.userId, params.roomId, file)
  return response(c, 200, 'Image uploaded', row)
}

export const getRoomReadStatus = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.getRoomReadStatus(user.userId, params.roomId)
  return response(c, 200, 'Read status retrieved', row)
}

export const unsendMessage = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { messageId: string }
  const row = await messagesService.unsendMessage(user.userId, params.messageId)
  return response(c, 200, 'Message removed', row)
}

export const listMyRooms = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { limit: number; cursor?: string }
  const result = await messagesService.listMyRooms(user.userId, {
    limit: q.limit,
    cursor: q.cursor,
  })
  return response(c, 200, 'Chat rooms retrieved successfully', result)
}

export const searchPublicRooms = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { q: string; limit: number }
  const items = await messagesService.searchPublicRooms(user.userId, q.q, q.limit)
  return response(c, 200, 'Public groups found', { items })
}

export const getInboxUnreadCount = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const count = await messagesService.countInboxUnreadRooms(user.userId)
  return response(c, 200, 'Inbox unread count retrieved', { count })
}

export const createRoom = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as { id?: string; name: string; isPublic: boolean }
  const row = await messagesService.createRoom(user.userId, body)
  return response(c, 201, 'Chat room created', row)
}

export const ensureDirectRoom = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as { peerUserId: string }
  const row = await messagesService.ensureFriendDirectRoom(user.userId, body.peerUserId)
  return response(c, 200, 'Direct chat ready', row)
}

export const joinRoom = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.joinRoom(user.userId, params.roomId)
  return response(c, 200, 'Joined chat room', row)
}

export const joinRoomByInviteToken = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as { token: string }
  const row = await messagesService.joinRoomByInviteToken(user.userId, body.token)
  return response(c, 200, 'Joined group via invite', row)
}

export const joinRoomByJoinCode = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as { code: string }
  const row = await messagesService.joinRoomByJoinCode(user.userId, body.code)
  return response(c, 200, 'Joined group via code', row)
}

export const regenerateGroupJoinCode = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.regenerateGroupJoinCode(user.userId, params.roomId)
  return response(c, 200, 'Join code reset', row)
}

export const regenerateGroupInviteToken = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.regenerateGroupInviteToken(user.userId, params.roomId)
  return response(c, 200, 'Invite link reset', row)
}

export const getInvitePreview = async (c: Context<AppEnv>): Promise<Response> => {
  const params = c.get('validatedParams') as { token: string }
  const row = await messagesService.getInvitePreview(params.token)
  return response(c, 200, 'Invite preview', row)
}

export const getRoomDetail = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.getRoomDetail(user.userId, params.roomId)
  return response(c, 200, 'Chat room details', row)
}

export const leaveRoom = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.leaveRoom(user.userId, params.roomId)
  return response(c, 200, 'Left chat room', row)
}

export const deleteGroupRoom = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.deleteGroupRoom(user.userId, params.roomId)
  return response(c, 200, 'Group deleted', row)
}

export const updateGroupRoomName = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const body = c.get('validatedBody') as { name: string }
  const row = await messagesService.updateGroupRoomName(user.userId, params.roomId, body.name)
  return response(c, 200, 'Group name updated', row)
}

export const uploadGroupRoomPicture = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const file = c.get('uploadedFile')
  const row = await messagesService.uploadGroupRoomPicture(user.userId, params.roomId, file)
  return response(c, 200, 'Group chat photo updated', row)
}

export const inviteMember = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const body = c.get('validatedBody') as { memberUserId: string }
  const row = await messagesService.inviteMember(user.userId, params.roomId, body.memberUserId)
  return response(c, 200, 'Member invited', row)
}

export const removeMember = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const body = c.get('validatedBody') as { memberUserId: string }
  const row = await messagesService.removeMember(user.userId, params.roomId, body.memberUserId)
  return response(c, 200, 'Member removed', row)
}

export const markRoomRead = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const row = await messagesService.markRoomRead(user.userId, params.roomId)
  return response(c, 200, 'Chat marked read', row)
}
