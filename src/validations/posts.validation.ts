import { z } from 'zod'

const postImageUrlSchema = z
  .string()
  .max(500)
  .refine((val) => val.startsWith('documents://') || /^https?:\/\/.+/.test(val), {
    message: 'Must be a valid URL or documents:// reference',
  })

const createPostFieldsSchema = z.object({
  content: z.string().trim().max(5000).default(''),
  activityId: z.string().min(1).optional().nullable(),
  imageUrl: postImageUrlSchema.optional().nullable(),
  imageUrl2: postImageUrlSchema.optional().nullable(),
  visibility: z.enum(['public', 'friends', 'private']).optional().default('public'),
  locationLabel: z.string().trim().max(280).optional().nullable(),
})

export const createPostBodySchema = createPostFieldsSchema.superRefine((data, ctx) => {
  const hasContent = data.content.length > 0
  const hasImage = Boolean(data.imageUrl?.trim() || data.imageUrl2?.trim())
  const hasActivity = Boolean(data.activityId?.trim())
  if (!hasContent && !hasImage && !hasActivity) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Add a caption, image, or activity',
      path: ['content'],
    })
  }
})

/** Zod 4: `.partial()` cannot be applied to schemas with `superRefine` — define update fields explicitly. */
export const updatePostBodySchema = z.object({
  content: z.string().trim().max(5000).optional(),
  activityId: z.string().min(1).optional().nullable(),
  imageUrl: postImageUrlSchema.optional().nullable(),
  imageUrl2: postImageUrlSchema.optional().nullable(),
  visibility: z.enum(['public', 'friends', 'private']).optional(),
  locationLabel: z.string().trim().max(280).optional().nullable(),
})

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

/** Explore → Routes: public posts with activity route, ≥1 km, at least one like, sorted by likes. */
export const listExploreRoutePostsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(10),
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
