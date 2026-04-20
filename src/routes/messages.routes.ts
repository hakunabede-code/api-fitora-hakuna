import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/messages.controller.js'
import { listMessagesQuerySchema, createMessageBodySchema } from '../validations/messages.validation.js'

const messages = new Hono<AppEnv>()
messages.use('*', authenticate, requireVerifiedEmail)
messages.get('/', validateZod(listMessagesQuerySchema, 'query'), ctrl.listMessages)
messages.post('/', validateZod(createMessageBodySchema, 'body'), ctrl.createMessage)
export default messages
