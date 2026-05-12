import { z } from 'zod'

export const torabotChatBodySchema = z.object({
  message: z.string().trim().min(1).max(8000),
})
