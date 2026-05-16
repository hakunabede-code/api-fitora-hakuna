import { z } from 'zod'

export const createPostBodySchema = z.object({
  content: z.string().trim().min(1).max(5000),
  activityId: z.string().min(1).optional().nullable(),
  imageUrl: z.string().max(500).refine(
    (val) => val.startsWith('documents://') || /^https?:\/\/.+/.test(val),
    { message: 'Must be a valid URL or documents:// reference' },
  ).optional().nullable(),
  visibility: z.enum(['public', 'friends', 'private']).optional().default('public'),
  locationLabel: z.string().trim().max(280).optional().nullable(),
})

export const updatePostBodySchema = createPostBodySchema.partial()

export const postIdParamsSchema = z.object({
  id: z.string().min(1),
})

export const getPostQuerySchema = z.object({
  commentsLimit: z.coerce.number().int().positive().max(50).optional(),
  commentsBefore: z.string().trim().min(1).max(36).optional(),
})

export const listPostsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(10),
  feed: z.enum(['all', 'following']).optional().default('all'),
  /** Keyset cursor (opaque) — when set, `page` is ignored. */
  cursor: z.string().min(1).optional(),
})

export const listSavedPostsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(10),
})

export const createCommentBodySchema = z.object({
  content: z.string().trim().min(1).max(100),
})

export const postCommentParamsSchema = z.object({
  id: z.string().min(1),
  commentId: z.string().min(1),
})

export const reportPostCategorySchema = z.enum([
  'spam',
  'harassment',
  'hate',
  'violence',
  'nudity',
  'misinformation',
  'other',
])

export const reportPostBodySchema = z.object({
  category: reportPostCategorySchema,
  details: z.string().trim().max(1000).optional().nullable(),
})
