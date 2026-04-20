import { z } from 'zod'

export const weeklyStatsQuerySchema = z.object({
  weekStart: z.string().date().optional(),
})

export const weeklyStatsHistoryQuerySchema = z.object({
  weeks: z.coerce.number().int().min(1).max(52).optional().default(7),
})
