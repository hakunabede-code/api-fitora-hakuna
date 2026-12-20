import { z } from 'zod'
import { ACTIVITY_TYPES } from '../constants/activity-types.js'

export const meetupIdParamsSchema = z.object({ id: z.string().trim().min(1).max(64) })

/** How far ahead, and how soon, a session may start is checked in the service, against the clock. */
export const createMeetupBodySchema = z.object({
  title: z.string().trim().min(3).max(80),
  sport: z.enum(ACTIVITY_TYPES),
  place: z.string().trim().min(3).max(160),
  note: z.string().trim().max(500).optional().nullable(),
  startsAt: z.coerce.date(),
  capacity: z.coerce.number().int().min(2).max(50).optional().nullable(),
})

export type CreateMeetupBody = z.infer<typeof createMeetupBodySchema>
