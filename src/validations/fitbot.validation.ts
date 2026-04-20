import { z } from 'zod'

export const fitbotChatBodySchema = z.object({
  message: z.string().trim().min(1).max(8000),
})
