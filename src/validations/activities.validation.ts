import { z } from 'zod'

export const createActivityBodySchema = z.object({
  type: z.enum(['RUNNING', 'CYCLING', 'WALKING', 'HIKING']),
  title: z.string().trim().min(1).max(200),
  distance: z.number().positive(),
  duration: z.number().int().positive(),
  calories: z.number().int().nonnegative(),
  avgPace: z.number().nonnegative(),
  avgSpeed: z.number().nonnegative(),
  elevGain: z.number().nonnegative(),
  route: z.record(z.string(), z.unknown()),
  splits: z.array(z.unknown()).optional().nullable(),
  isPublic: z.boolean().optional().default(true),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
})

export const updateActivityBodySchema = createActivityBodySchema.partial()

export const activityIdParamsSchema = z.object({
  id: z.string().min(1),
})

export const listActivitiesQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  userId: z.string().uuid().optional(),
  publicOnly: z.coerce.boolean().optional(),
})
