import { z } from 'zod'

export const bodyWeightHistoryQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(365).optional().default(90),
})
