import { z } from 'zod'
import { ACTIVITY_TYPES } from '../constants/activity-types.js'

const activityTypeSchema = z.enum(ACTIVITY_TYPES)
const metricSchema = z.enum(['DISTANCE', 'ACTIVITIES', 'CALORIES'])

/** An empty list counts every sport; duplicates are dropped. */
const activityTypesSchema = z
  .array(activityTypeSchema)
  .max(ACTIVITY_TYPES.length)
  .transform((types) => [...new Set(types)])

export const challengeIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
})

export const createChallengeBodySchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().trim().max(1000).optional().nullable(),
    metric: metricSchema,
    target: z.coerce.number().positive().max(1_000_000),
    activityTypes: activityTypesSchema.optional().default([]),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
  })
  .refine((b) => b.endsAt > b.startsAt, { message: 'endsAt must be after startsAt', path: ['endsAt'] })

/** Dates are checked against each other in the service, where the stored ones are known. */
export const updateChallengeBodySchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  metric: metricSchema.optional(),
  target: z.coerce.number().positive().max(1_000_000).optional(),
  activityTypes: activityTypesSchema.optional(),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date().optional(),
  isActive: z.boolean().optional(),
})

export type CreateChallengeBody = z.infer<typeof createChallengeBodySchema>
export type UpdateChallengeBody = z.infer<typeof updateChallengeBodySchema>
