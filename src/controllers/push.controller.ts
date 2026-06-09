import type { Context } from 'hono'
import type { z } from 'zod'
import type { AppEnv } from '../types/context.js'
import { AppError } from '../errors/AppError.js'
import { browserOriginFromRequestHeaders } from '../helpers/frontendOrigin.js'
import { response } from '../helpers/response.js'
import * as pushService from '../services/push/push.service.js'
import { enableReactionPushOnSubscribe } from '../services/notification-preferences.service.js'
import { pushSubscribeBodySchema, pushUnsubscribeBodySchema } from '../validations/push.validation.js'

export async function postSubscribe(c: Context<AppEnv>) {
  const user = c.get('user')
  if (!pushService.isWebPushConfigured()) {
    throw new AppError('Web push is not configured on this server', 503, 'WEB_PUSH_DISABLED_503')
  }
  const body = c.get('validatedBody') as z.infer<typeof pushSubscribeBodySchema>
  const requestOrigin = browserOriginFromRequestHeaders((name) => c.req.header(name))
  await pushService.savePushSubscription(user.userId, body, requestOrigin)
  await enableReactionPushOnSubscribe(user.userId)
  return response(c, 200, 'Subscribed')
}

export async function deleteUnsubscribe(c: Context<AppEnv>) {
  const user = c.get('user')
  const body = c.get('validatedBody') as z.infer<typeof pushUnsubscribeBodySchema>
  await pushService.removePushSubscription(user.userId, body.endpoint)
  return response(c, 200, 'Unsubscribed')
}

export type PushSubscribeBody = z.infer<typeof pushSubscribeBodySchema>
