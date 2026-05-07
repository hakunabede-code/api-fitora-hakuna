import { z } from 'zod'

const chatRoomIdSchema = z.string().trim().min(1).max(191).regex(/^[a-z0-9_-]+$/, 'Room id may only include lowercase letters, numbers, underscore, and hyphen')

export const listMessagesQuerySchema = z.object({
  roomId: chatRoomIdSchema,
  limit: z.coerce.number().int().positive().max(100).optional().default(50),
})

export const createMessageBodySchema = z.object({
  roomId: chatRoomIdSchema,
  clientMessageId: z.string().trim().min(1).max(64).optional(),
  /** Reply-to message id (must belong to the same room). */
  replyToMessageId: z.string().trim().min(1).max(36).optional(),
  content: z.string().trim().min(1).max(4000),
})

export const unsendMessageParamsSchema = z.object({
  messageId: z.string().trim().min(1).max(36),
})

export const createChatRoomBodySchema = z.object({
  id: chatRoomIdSchema,
  name: z.string().trim().min(1).max(120),
  isPublic: z.boolean().optional().default(false),
})

export const roomIdParamsSchema = z.object({
  roomId: chatRoomIdSchema,
})

export const inviteToRoomBodySchema = z.object({
  memberUserId: z.string().trim().uuid(),
})

/** Join via share link (magic token works for both public and private groups). */
export const joinInviteTokenBodySchema = z.object({
  token: z.string().trim().uuid(),
})

export const directRoomBodySchema = z.object({
  peerUserId: z.string().trim().uuid(),
})
