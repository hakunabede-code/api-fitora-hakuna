import { z } from 'zod'
import { usernameFieldSchema } from './username.validation.js'

export const adminUsersQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  search: z.string().trim().max(100).optional(),
  type: z.enum(['ATHLETE', 'TRAINER', 'ADMIN', 'SUPER_ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional(),
})

export const adminReportsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(20),
})

export const adminTrainersQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(20),
  search: z.string().trim().max(100).optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']).optional(),
})

export const adminTrainerStatusBodySchema = z.object({
  action: z.enum(['APPROVE', 'SUSPEND', 'REJECT', 'REINSTATE']),
  reason: z.string().trim().max(500).optional(),
})

export const adminActivityLogQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(50),
  targetType: z.enum(['USER', 'POST', 'TRAINER', 'CHALLENGE', 'MEETUP']).optional(),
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
  visibility: z.enum(['PUBLIC', 'FRIENDS', 'PRIVATE']).optional(),
  hidden: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  featured: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
})

export const adminPostIdParamsSchema = z.object({
  postId: z.string().trim().min(1).max(40),
})

export const adminPostHiddenBodySchema = z.object({
  hidden: z.boolean(),
})

export const adminPostFeaturedBodySchema = z.object({
  featured: z.boolean(),
})

export const adminEditPostBodySchema = z
  .object({
    content: z.string().trim().max(5000).optional(),
    visibility: z.enum(['PUBLIC', 'FRIENDS', 'PRIVATE']).optional(),
  })
  .refine((d) => d.content !== undefined || d.visibility !== undefined, {
    message: 'Nothing to update',
  })

export const adminCreateAccountBodySchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email format'),
  username: usernameFieldSchema,
  name: z.string().trim().max(200).optional(),
  type: z.enum(['ATHLETE', 'ADMIN']),
})
