import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { handleUpload } from '../middleware/upload.middleware.js'
import * as ctrl from '../controllers/messages.controller.js'
import {
  createChatRoomBodySchema,
  createMessageBodySchema,
  directRoomBodySchema,
  inviteToRoomBodySchema,
  joinInviteTokenBodySchema,
  joinJoinCodeBodySchema,
  listMessagesQuerySchema,
  listMyRoomsQuerySchema,
  searchPublicRoomsQuerySchema,
  roomIdParamsSchema,
  unsendMessageParamsSchema,
  updateChatRoomNameBodySchema,
} from '../validations/messages.validation.js'

const messages = new Hono<AppEnv>()
messages.use('*', authenticate, requireVerifiedEmail)
messages.get('/inbox-unread-count', ctrl.getInboxUnreadCount)
messages.get('/rooms', validateZod(listMyRoomsQuerySchema, 'query'), ctrl.listMyRooms)
messages.get(
  '/rooms/search',
  validateZod(searchPublicRoomsQuerySchema, 'query'),
  ctrl.searchPublicRooms,
)
messages.post('/rooms/direct', validateZod(directRoomBodySchema, 'body'), ctrl.ensureDirectRoom)
messages.post('/rooms', validateZod(createChatRoomBodySchema, 'body'), ctrl.createRoom)
messages.post(
  '/rooms/join-invite',
  validateZod(joinInviteTokenBodySchema, 'body'),
  ctrl.joinRoomByInviteToken,
)
messages.post(
  '/rooms/join-code',
  validateZod(joinJoinCodeBodySchema, 'body'),
  ctrl.joinRoomByJoinCode,
)
messages.get('/rooms/:roomId', validateZod(roomIdParamsSchema, 'params'), ctrl.getRoomDetail)
messages.get(
  '/rooms/:roomId/read-status',
  validateZod(roomIdParamsSchema, 'params'),
  ctrl.getRoomReadStatus,
)
messages.post(
  '/upload/:roomId',
  validateZod(roomIdParamsSchema, 'params'),
  handleUpload(),
  ctrl.uploadChatImage,
)
messages.post('/rooms/:roomId/join', validateZod(roomIdParamsSchema, 'params'), ctrl.joinRoom)
messages.post('/rooms/:roomId/leave', validateZod(roomIdParamsSchema, 'params'), ctrl.leaveRoom)
messages.post('/rooms/:roomId/delete', validateZod(roomIdParamsSchema, 'params'), ctrl.deleteGroupRoom)
messages.patch(
  '/rooms/:roomId',
  validateZod(roomIdParamsSchema, 'params'),
  validateZod(updateChatRoomNameBodySchema, 'body'),
  ctrl.updateGroupRoomName,
)
messages.post('/rooms/:roomId/read', validateZod(roomIdParamsSchema, 'params'), ctrl.markRoomRead)
messages.post(
  '/rooms/:roomId/picture',
  validateZod(roomIdParamsSchema, 'params'),
  handleUpload(),
  ctrl.uploadGroupRoomPicture,
)
messages.post(
  '/rooms/:roomId/regenerate-join-code',
  validateZod(roomIdParamsSchema, 'params'),
  ctrl.regenerateGroupJoinCode,
)
messages.post(
  '/rooms/:roomId/regenerate-invite-token',
  validateZod(roomIdParamsSchema, 'params'),
  ctrl.regenerateGroupInviteToken,
)
messages.post(
  '/rooms/:roomId/invite',
  validateZod(roomIdParamsSchema, 'params'),
  validateZod(inviteToRoomBodySchema, 'body'),
  ctrl.inviteMember,
)
messages.post(
  '/rooms/:roomId/remove-member',
  validateZod(roomIdParamsSchema, 'params'),
  validateZod(inviteToRoomBodySchema, 'body'),
  ctrl.removeMember,
)
messages.post(
  '/unsend/:messageId',
  validateZod(unsendMessageParamsSchema, 'params'),
  ctrl.unsendMessage,
)
messages.get('/', validateZod(listMessagesQuerySchema, 'query'), ctrl.listMessages)
messages.post('/', validateZod(createMessageBodySchema, 'body'), ctrl.createMessage)
export default messages
