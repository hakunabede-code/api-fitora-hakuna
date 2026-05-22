import { z } from 'zod'

const chatRoomIdSchema = z.string().trim().min(1).max(191).regex(/^[a-z0-9_-]+$/, 'Room id may only include lowercase letters, numbers, underscore, and hyphen')

export const listMyRoomsQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(100).optional().default(50),
  cursor: z.string().trim().min(1).optional(),
})

export const searchPublicRoomsQuerySchema = z.object({
  q: z.string().trim().min(2).max(80),
  limit: z.coerce.number().int().positive().max(30).optional().default(20),
})

export const listMessagesQuerySchema = z.object({
  roomId: chatRoomIdSchema,
  limit: z.coerce.number().int().positive().max(100).optional().default(50),
  /** Load messages older than this message id (keyset cursor). */
  before: z.string().trim().min(1).max(36).optional(),
})

export const createMessageBodySchema = z
  .object({
    roomId: chatRoomIdSchema,
    clientMessageId: z.string().trim().min(1).max(64).optional(),
    /** Reply-to message id (must belong to the same room). */
    replyToMessageId: z.string().trim().min(1).max(36).optional(),
    content: z.string().trim().max(4000).optional(),
    imageUrl: z.string().trim().url().max(2048).optional(),
  })
  .superRefine((data, ctx) => {
    const hasText = Boolean(data.content?.trim())
    const hasImage = Boolean(data.imageUrl?.trim())
    if (!hasText && !hasImage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Message must include text or an image',
        path: ['content'],
      })
    }
    if (hasText && hasImage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Send text or an image, not both',
        path: ['content'],
      })
    }
  })

export const unsendMessageParamsSchema = z.object({
  messageId: z.string().trim().min(1).max(36),
})

export const createChatRoomBodySchema = z.object({
  /** Optional legacy client id; when omitted the server assigns a unique room id. */
  id: chatRoomIdSchema.optional(),
  name: z.string().trim().min(1).max(120),
  isPublic: z.boolean().optional().default(false),
})

export const roomIdParamsSchema = z.object({
  roomId: chatRoomIdSchema,
})

export const updateChatRoomNameBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
})

export const inviteToRoomBodySchema = z.object({
  memberUserId: z.string().trim().uuid(),
})

/** Join via share link (magic token works for both public and private groups). */
export const joinInviteTokenBodySchema = z.object({
  token: z.string().trim().uuid(),
})

/** Join via 6-digit group code. */
export const joinJoinCodeBodySchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Join code must be 6 digits'),
})

/** Public preview for invite landing (no auth). */
export const invitePreviewTokenParamsSchema = z.object({
  token: z.string().trim().uuid(),
})

export const directRoomBodySchema = z.object({
  peerUserId: z.string().trim().uuid(),
})
