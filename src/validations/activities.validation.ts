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
  route: z.record(z.string(), z.unknown()).refine(
    (obj) => JSON.stringify(obj).length <= 500_000,
    { message: 'Route data too large (max 500KB)' },
  ),
  splits: z.array(z.unknown()).max(500).optional().nullable(),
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
  limit: z.coerce.number().int().positive().max(100).optional().default(15),
  userId: z.string().uuid().optional(),
  publicOnly: z.coerce.boolean().optional(),
})

export const exploreRoutesQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(20),
})
