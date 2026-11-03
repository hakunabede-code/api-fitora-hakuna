import { z } from 'zod'

export const adminUsersQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  search: z.string().trim().max(100).optional(),
  type: z.enum(['ATHLETE', 'TRAINER', 'ADMIN', 'SUPER_ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional(),
})

export const adminUserIdParamsSchema = z.object({
  userId: z.string().uuid(),
})

export const adminUpdateUserBodySchema = z
  .object({
    status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional(),
    type: z.enum(['ATHLETE', 'TRAINER', 'ADMIN', 'SUPER_ADMIN']).optional(),
  })
  .refine((data) => data.status !== undefined || data.type !== undefined, {
    message: 'At least one of status or type is required',
  })

export const adminPostsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(20),
  search: z.string().trim().max(100).optional(),
  featured: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
})

export const adminPostIdParamsSchema = z.object({
  postId: z.string().trim().min(1).max(40),
})

export const adminPostFeaturedBodySchema = z.object({
  featured: z.boolean(),
})
