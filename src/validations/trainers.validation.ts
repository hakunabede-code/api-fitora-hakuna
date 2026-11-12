import { z } from 'zod'
import { TRAINER_SPECIALIZATIONS } from './trainer.validation.js'

export const trainerIdParamsSchema = z.object({
  trainerId: z.string().trim().min(1).max(30),
})

export const trainerReviewsListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  /** Only reviews with this many stars. */
  rating: z.coerce.number().int().min(1).max(5).optional(),
})

export const trainerSearchQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  specialization: z.enum(TRAINER_SPECIALIZATIONS).optional(),
  sortBy: z.enum(['clients', 'likes']).optional().default('clients'),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(20),
})

export const submitTrainerReviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
})

export type SubmitTrainerReviewDto = z.infer<typeof submitTrainerReviewSchema>
