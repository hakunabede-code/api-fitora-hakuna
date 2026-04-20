import { z } from 'zod'

export const createPostBodySchema = z.object({
  content: z.string().trim().min(1).max(5000),
  activityId: z.string().min(1).optional().nullable(),
  imageUrl: z.string().url().max(500).optional().nullable(),
})

export const updatePostBodySchema = createPostBodySchema.partial()

export const postIdParamsSchema = z.object({
  id: z.string().min(1),
})

export const listPostsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
})

export const createCommentBodySchema = z.object({
  content: z.string().trim().min(1).max(2000),
})
