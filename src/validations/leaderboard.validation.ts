import { z } from 'zod'

export const leaderboardQuerySchema = z.object({
  period: z.enum(['week', 'month', 'all']).optional().default('week'),
  metric: z.enum(['distance', 'calories']).optional().default('distance'),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
})
