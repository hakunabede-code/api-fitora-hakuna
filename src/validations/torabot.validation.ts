import { z } from 'zod'

/** Matches the app's composer limit; long enough for a detailed question, short enough to keep Gemini cheap. */
export const TORABOT_MESSAGE_MAX = 2000

export const torabotChatBodySchema = z.object({
  message: z.string().trim().min(1).max(TORABOT_MESSAGE_MAX),
  /** The app's language, used when Torabot cannot tell which language the question is in. */
  locale: z.enum(['en', 'ms']).optional(),
})

export const torabotMessagesQuerySchema = z.object({
  /** Id of the oldest message already loaded: the page ends just before it. */
  before: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
})
