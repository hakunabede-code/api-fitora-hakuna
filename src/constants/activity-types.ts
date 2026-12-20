import type { ActivityType } from '@prisma/client'

/** Every sport an activity, a challenge or a group session can have. */
export const ACTIVITY_TYPES = [
  'RUNNING',
  'CYCLING',
  'WALKING',
  'HIKING',
  'WORKOUT',
  'BADMINTON',
  'FOOTBALL',
] as const satisfies readonly ActivityType[]
