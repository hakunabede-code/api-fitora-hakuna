import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { pushSubscribeBodySchema, pushUnsubscribeBodySchema } from '../validations/push.validation.js'
import * as pushController from '../controllers/push.controller.js'

const push = new Hono<AppEnv>()

push.use('*', authenticate, requireVerifiedEmail)

push.post(
  '/subscribe',
  validateZod(pushSubscribeBodySchema, 'body'),
  pushController.postSubscribe,
)

push.delete(
  '/unsubscribe',
  validateZod(pushUnsubscribeBodySchema, 'body'),
  pushController.deleteUnsubscribe,
)

export default push
