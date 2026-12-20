import { z } from 'zod'

/** One plan for now; the field is there so a second tier does not need a migration. */
export const proInterestBodySchema = z.object({
  plan: z.enum(['pro']).optional().default('pro'),
})
