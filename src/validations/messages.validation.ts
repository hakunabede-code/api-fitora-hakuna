import { z } from 'zod'

export const listMessagesQuerySchema = z.object({
  roomId: z.string().min(1).max(191),
  limit: z.coerce.number().int().positive().max(100).optional().default(50),
})

export const createMessageBodySchema = z.object({
  roomId: z.string().min(1).max(191),
  content: z.string().trim().min(1).max(4000),
})
