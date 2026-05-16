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
