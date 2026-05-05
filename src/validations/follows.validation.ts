import { z } from 'zod'

export const followTargetParamsSchema = z.object({
  targetUserId: z.string().uuid(),
})

export const followListParamsSchema = z.object({
  userId: z.string().uuid(),
})

export const followSuggestionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
})

export const followListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(15),
  /** Owner-only: list private (“only me”) posts on your own profile. */
  visibility: z.enum(['private']).optional(),
})

export const publicProfileParamsSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(4)
    .max(20)
    .regex(/^[a-z0-9._]+$/),
})

export const followStatusParamsSchema = z.object({
  userId: z.string().uuid(),
})
