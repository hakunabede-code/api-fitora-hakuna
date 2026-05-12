import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/torabot.controller.js'
import { torabotChatBodySchema } from '../validations/torabot.validation.js'

const torabot = new Hono<AppEnv>()
torabot.use('*', authenticate, requireVerifiedEmail)
torabot.post('/chat', validateZod(torabotChatBodySchema, 'body'), ctrl.chat)
export default torabot
