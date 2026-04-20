import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/fitbot.controller.js'
import { fitbotChatBodySchema } from '../validations/fitbot.validation.js'

const fitbot = new Hono<AppEnv>()
fitbot.use('*', authenticate, requireVerifiedEmail)
fitbot.post('/chat', validateZod(fitbotChatBodySchema, 'body'), ctrl.chat)
export default fitbot
