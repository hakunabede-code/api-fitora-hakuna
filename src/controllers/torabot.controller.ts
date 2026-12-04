import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { AppError } from '../errors/AppError.js'
import logger from '../config/logger.js'
import * as torabotService from '../services/torabot.service.js'

type ChatBody = { message: string; locale?: torabotService.TorabotLocale }

export const chat = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { message, locale } = c.get('validatedBody') as ChatBody
  const result = await torabotService.chat(user.userId, message, locale)
  return response(c, 200, 'OK', result)
}

/**
 * The reply as server-sent events: `delta` `{ text }` while Torabot writes, then `done`
 * `{ question, reply }` once both are stored, or `error` `{ statusCode, errorCode, message, data? }`
 * if Gemini fails midway (nothing is stored then). A failure before the first words is a plain
 * JSON error, as from `POST /chat`. When the person leaves mid-reply, the reply still finishes and
 * is stored, so it is in the history when they come back.
 */
export const streamChat = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { message, locale } = c.get('validatedBody') as ChatBody
  const started = await torabotService.startChatStream(user.userId, message, locale)

  c.header('X-Accel-Buffering', 'no')
  return streamSSE(c, async (stream) => {
    const send = async (event: string, data: unknown) => {
      if (!stream.aborted) await stream.writeSSE({ event, data: JSON.stringify(data) })
    }
    let reply = ''
    try {
      for await (const text of started.chunks) {
        reply += text
        await send('delta', { text })
      }
      await send('done', await started.save(reply))
    } catch (e) {
      const err = e instanceof AppError ? e : new AppError('Torabot could not reply', 502, 'TORABOT_FAILED_502')
      if (!(e instanceof AppError)) logger.error({ error: e instanceof Error ? e.message : String(e) }, '[torabot] stream failed')
      await send('error', { statusCode: err.statusCode, errorCode: err.errorCode, message: err.message, data: err.data })
    }
  })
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
