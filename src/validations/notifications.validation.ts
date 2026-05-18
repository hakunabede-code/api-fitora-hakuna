import { z } from 'zod'

export const listNotificationsQuerySchema = z.object({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  /** Keyset cursor — load notifications older than this id. */
  before: z.string().trim().min(1).max(36).optional(),
})

export const notificationIdParamsSchema = z.object({
  id: z.string().min(1),
})

export const notificationPreferencesPatchSchema = z
  .object({
    reactions: z.boolean().optional(),
    leaderboard: z.boolean().optional(),
    reminders: z.boolean().optional(),
    tips: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one preference field is required',
  })
