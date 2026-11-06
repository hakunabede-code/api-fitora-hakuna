import { z } from 'zod'
import { PUBLIC_FEED_MAX } from '../services/publicFeed.service.js'

export const publicFeedQuerySchema = z.object({
  /** Offset into the curated reel (the `nextCursor` of the previous page). */
  cursor: z.coerce.number().int().min(0).max(PUBLIC_FEED_MAX).optional(),
  limit: z.coerce.number().int().positive().max(10).optional().default(6),
})

export const publicPostIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(40),
})

export const publicSuggestionsQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(30).optional().default(10),
})
