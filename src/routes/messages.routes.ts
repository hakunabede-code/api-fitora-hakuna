import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/messages.controller.js'
import {
  createChatRoomBodySchema,
  createMessageBodySchema,
  directRoomBodySchema,
  inviteToRoomBodySchema,
  listMessagesQuerySchema,
  roomIdParamsSchema,
} from '../validations/messages.validation.js'

const messages = new Hono<AppEnv>()
messages.use('*', authenticate, requireVerifiedEmail)
messages.get('/rooms', ctrl.listMyRooms)
messages.post('/rooms/direct', validateZod(directRoomBodySchema, 'body'), ctrl.ensureDirectRoom)
messages.post('/rooms', validateZod(createChatRoomBodySchema, 'body'), ctrl.createRoom)
messages.post('/rooms/:roomId/join', validateZod(roomIdParamsSchema, 'params'), ctrl.joinRoom)
messages.post(
  '/rooms/:roomId/invite',
  validateZod(roomIdParamsSchema, 'params'),
  validateZod(inviteToRoomBodySchema, 'body'),
  ctrl.inviteMember,
)
messages.get('/', validateZod(listMessagesQuerySchema, 'query'), ctrl.listMessages)
messages.post('/', validateZod(createMessageBodySchema, 'body'), ctrl.createMessage)
export default messages
