import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { torabotRateLimit } from '../middleware/rateLimit.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/torabot.controller.js'
import { torabotChatBodySchema, torabotMessagesQuerySchema } from '../validations/torabot.validation.js'

const torabot = new Hono<AppEnv>()
torabot.use('*', authenticate, requireVerifiedEmail)
/** Per-user Gemini cost cap. Applied after `authenticate` so the userId key resolves. */
torabot.post('/chat', torabotRateLimit, validateZod(torabotChatBodySchema, 'body'), ctrl.chat)
/** The same, with the reply streamed as server-sent events (see `ctrl.streamChat`). */
torabot.post('/chat/stream', torabotRateLimit, validateZod(torabotChatBodySchema, 'body'), ctrl.streamChat)
torabot.get('/messages', validateZod(torabotMessagesQuerySchema, 'query'), ctrl.listMessages)
torabot.delete('/messages', ctrl.clearMessages)
export default torabot
