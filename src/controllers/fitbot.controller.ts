import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as fitbotService from '../services/fitbot.service.js'

export const chat = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { message } = c.get('validatedBody') as { message: string }
  const result = await fitbotService.chat(user.userId, message)
  return response(c, 200, 'OK', result)
}
