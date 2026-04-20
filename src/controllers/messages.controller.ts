import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as messagesService from '../services/messages.service.js'

export const listMessages = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as { roomId: string; limit: number }
  const items = await messagesService.listMessages(q.roomId, q.limit)
  return response(c, 200, 'Messages retrieved successfully', items)
}

export const createMessage = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as { roomId: string; content: string }
  const row = await messagesService.createMessage(user.userId, body.roomId, body.content)
  return response(c, 201, 'Message sent', row)
}
