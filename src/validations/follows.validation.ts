import { z } from 'zod'
import { usernameLookupSchema } from './username.validation.js'

export const followTargetParamsSchema = z.object({
  targetUserId: z.string().uuid(),
})

export const reportUserBodySchema = z.object({
  category: z.enum(['spam', 'harassment', 'hate', 'violence', 'nudity', 'misinformation', 'other']),
  details: z.string().trim().max(1000).optional().nullable(),
})

export const followListParamsSchema = z.object({
  userId: z.string().uuid(),
})

export const followSuggestionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
})

export const followListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(10),
  /** Owner-only: list private (“only me”) posts on your own profile. */
  visibility: z.enum(['private']).optional(),
})

export const publicProfileParamsSchema = z.object({
  username: usernameLookupSchema,
})

export const followStatusParamsSchema = z.object({
  userId: z.string().uuid(),
})
