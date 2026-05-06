import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as messagesService from '../services/messages.service.js'

export const listMessages = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { roomId: string; limit: number }
  const items = await messagesService.listMessages(user.userId, q.roomId, q.limit)
  return response(c, 200, 'Messages retrieved successfully', items)
}

export const createMessage = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as { roomId: string; content: string; clientMessageId?: string }
  const row = await messagesService.createMessage(user.userId, body.roomId, body.content, body.clientMessageId)
  return response(c, 201, 'Message sent', row)
}

export const listMyRooms = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const rows = await messagesService.listMyRooms(user.userId)
  return response(c, 200, 'Chat rooms retrieved successfully', rows)
}

export const createRoom = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as { id: string; name: string; isPublic: boolean }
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

export const inviteMember = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const params = c.get('validatedParams') as { roomId: string }
  const body = c.get('validatedBody') as { memberUserId: string }
  const row = await messagesService.inviteMember(user.userId, params.roomId, body.memberUserId)
  return response(c, 200, 'Member invited', row)
}
