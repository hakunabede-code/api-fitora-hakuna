import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as torabotService from '../services/torabot.service.js'

export const chat = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { message, locale } = c.get('validatedBody') as { message: string; locale?: torabotService.TorabotLocale }
  const result = await torabotService.chat(user.userId, message, locale)
  return response(c, 200, 'OK', result)
}

export const listMessages = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const query = c.get('validatedQuery') as { before?: string; limit: number }
  const result = await torabotService.listMessages(user.userId, query)
  return response(c, 200, 'OK', result)
}

export const clearMessages = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const result = await torabotService.clearMessages(user.userId)
  return response(c, 200, 'OK', result)
}
