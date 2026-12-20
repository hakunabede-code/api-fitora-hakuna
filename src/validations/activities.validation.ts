import { z } from 'zod'
import { extractRoutePath, routePathDistanceKm } from '../helpers/routeGeometry.js'
import { MAP_VISIBILITY_VALUES } from '../helpers/routePrivacy.js'
import { ACTIVITY_TYPES } from '../constants/activity-types.js'

/**
 * Activity ingestion is the only write surface behind the public leaderboard —
 * `leaderboard.service.ts` sums `activities.distance_km` directly, and
 * `weeklyStats` is derived (read-only) from the same rows. Before these bounds
 * existed the schema accepted `distance: z.number().positive()` with no ceiling
 * and no cross-checks, so a single request with `distance: 999999` took first
 * place.
 *
 * These limits exist to reject impossible payloads, not to police athletic
 * performance. Every ceiling is set well clear of any real human result so that
 * a genuine session is never rejected — the marathon world record averages
 * ~21 km/h, and `MAX_AVG_SPEED_KMH_BY_TYPE.RUNNING` is more than double that.
 */

/** Absolute per-field ceilings, independent of sport. */
const MAX_DISTANCE_KM = 1_000
const MAX_DURATION_SEC = 24 * 60 * 60
const MAX_CALORIES = 20_000
const MAX_ELEV_GAIN_M = 10_000
const MAX_AVG_PACE_MIN_PER_KM = 240
const MAX_AVG_SPEED_KMH = 200

/**
 * Average-speed ceiling per sport, in km/h. Deliberately generous: this is an
 * average over a whole session, so it only has to catch the absurd. Cycling is
 * high because sustained descents genuinely reach those speeds.
 *
 * Mirrors the intent of `SPEED_CAP_MPS` in the client GPS filter
 * (`frontend-fitora/lib/fitora/gps-track-filter.ts`), but that one caps a single
 * sample and can be bypassed by anyone calling the API directly.
 */
const MAX_AVG_SPEED_KMH_BY_TYPE = {
  WALKING: 20,
  HIKING: 20,
  RUNNING: 45,
  CYCLING: 120,
  WORKOUT: 20,
  BADMINTON: 20,
  FOOTBALL: 25,
} as const

/**
 * Tolerance for `duration` exceeding the `startedAt`→`endedAt` window. Moving
 * time can never exceed elapsed wall-clock time; a few seconds of slack absorbs
 * rounding between the client's timer and its ISO timestamps.
 */
const DURATION_WINDOW_TOLERANCE_SEC = 60

/** Client clocks drift. Allow modest skew before treating a start as bogus. */
const FUTURE_START_TOLERANCE_MS = 10 * 60 * 1000

/**
 * Below this distance the implied-speed ratio is dominated by GPS noise rather
 * than movement — a 10 m session lasting one second computes to 36 km/h and
 * would wrongly fail the walking ceiling. The client allows saving from 10 m
 * (`MIN_TRACK_SAVE_DISTANCE_KM`), so the ratio check is skipped under this
 * threshold. Nothing is lost: a sub-50 m activity cannot meaningfully move a
 * leaderboard, and the absolute ceilings above still apply.
 */
const SPEED_CHECK_MIN_DISTANCE_KM = 0.05

/**
 * How far the claimed distance may exceed the length of the submitted GPS path.
 *
 * The client downsamples the track to 150 points before sending it
 * (`TRACKING_PATH_ENCODE_MAX_POINTS`), which cuts corners and therefore
 * *under*-reports — a winding route can measure noticeably shorter than the
 * distance accumulated live. 3x leaves generous room for that while still
 * catching a claim of hundreds of kilometres attached to a few hundred metres
 * of track.
 */
const MAX_DISTANCE_OVER_PATH_RATIO = 3

const activityShape = {
  type: z.enum(ACTIVITY_TYPES),
  title: z.string().trim().min(1).max(200),
  distance: z
    .number()
    .positive()
    .max(MAX_DISTANCE_KM, `Distance must be ${MAX_DISTANCE_KM} km or less`),
  duration: z
    .number()
    .int()
    .positive()
    .max(MAX_DURATION_SEC, 'Duration must be 24 hours or less'),
  calories: z.number().int().nonnegative().max(MAX_CALORIES),
  avgPace: z.number().nonnegative().max(MAX_AVG_PACE_MIN_PER_KM),
  avgSpeed: z.number().nonnegative().max(MAX_AVG_SPEED_KMH),
  elevGain: z.number().nonnegative().max(MAX_ELEV_GAIN_M),
  route: z.record(z.string(), z.unknown()).refine(
    (obj) => JSON.stringify(obj).length <= 500_000,
    { message: 'Route data too large (max 500KB)' },
  ),
  splits: z.array(z.unknown()).max(500).optional().nullable(),
  isPublic: z.boolean().optional().default(true),
  /** How much of the route others see (stored on the route). */
  mapVisibility: z.enum(MAP_VISIBILITY_VALUES).optional(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
}

type ActivityFields = {
  type?: keyof typeof MAX_AVG_SPEED_KMH_BY_TYPE
  distance?: number
  duration?: number
  startedAt?: string
  endedAt?: string
  route?: unknown
}

/**
 * Cross-field plausibility. Each check runs only when the fields it needs are
 * present, so the same logic serves both the full create body and the partial
 * update body.
 */
function checkActivityConsistency(data: ActivityFields, ctx: z.RefinementCtx): void {
  const started = data.startedAt ? Date.parse(data.startedAt) : Number.NaN
  const ended = data.endedAt ? Date.parse(data.endedAt) : Number.NaN
  const hasWindow = Number.isFinite(started) && Number.isFinite(ended)

  if (hasWindow && ended <= started) {
    ctx.addIssue({
      code: 'custom',
      path: ['endedAt'],
      message: 'endedAt must be after startedAt',
    })
  }

  if (Number.isFinite(started) && started > Date.now() + FUTURE_START_TOLERANCE_MS) {
    ctx.addIssue({
      code: 'custom',
      path: ['startedAt'],
      message: 'startedAt cannot be in the future',
    })
  }

  // Moving time cannot exceed the elapsed wall-clock window it sits inside.
  if (hasWindow && ended > started && data.duration != null) {
    const windowSec = (ended - started) / 1000
    if (data.duration > windowSec + DURATION_WINDOW_TOLERANCE_SEC) {
      ctx.addIssue({
        code: 'custom',
        path: ['duration'],
        message: 'duration is longer than the time between startedAt and endedAt',
      })
    }
  }

  // The check that actually protects the leaderboard: distance has to be
  // reachable in the time claimed, for the sport claimed.
  if (
    data.distance != null &&
    data.distance >= SPEED_CHECK_MIN_DISTANCE_KM &&
    data.duration != null &&
    data.duration > 0 &&
    data.type
  ) {
    const impliedKmh = data.distance / (data.duration / 3600)
    const cap = MAX_AVG_SPEED_KMH_BY_TYPE[data.type]
    if (impliedKmh > cap) {
      ctx.addIssue({
        code: 'custom',
        path: ['distance'],
        message: `Distance implies ${impliedKmh.toFixed(1)} km/h average, above the ${cap} km/h limit for ${data.type}`,
      })
    }
  }

  // Measure the submitted track and require the claim to be supported by it.
  // Only runs when a usable path is present: an absent path means "cannot
  // measure", and blocking that outright would rule out non-GPS entry.
  if (data.distance != null && data.route != null) {
    const path = extractRoutePath(data.route)
    const pathKm = routePathDistanceKm(path)
    if (path.length >= 2 && pathKm > 0 && data.distance > pathKm * MAX_DISTANCE_OVER_PATH_RATIO) {
      ctx.addIssue({
        code: 'custom',
        path: ['distance'],
        message: `Distance of ${data.distance.toFixed(2)} km is not supported by the submitted route (${pathKm.toFixed(2)} km of track)`,
      })
    }
  }
}

export const createActivityBodySchema = z
  .object(activityShape)
  .superRefine((data, ctx) => checkActivityConsistency(data, ctx))

/**
 * PATCH accepts any subset. Cross-field checks still run on whichever pairs the
 * caller supplied — note that a partial update cannot be checked against the
 * *stored* values here, so the service layer remains responsible for anything
 * that needs the existing row.
 */
export const updateActivityBodySchema = z
  .object(activityShape)
  .partial()
  .superRefine((data, ctx) => checkActivityConsistency(data, ctx))

export const activityIdParamsSchema = z.object({
  id: z.string().min(1),
})

export const listActivitiesQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(15),
  userId: z.string().uuid().optional(),
  publicOnly: z.coerce.boolean().optional(),
  /** Only activities started at or after this time (the Progress chart's window). */
  from: z.string().datetime().optional(),
})

export const ACTIVITY_LIMITS = {
  MAX_DISTANCE_KM,
  MAX_DURATION_SEC,
  MAX_CALORIES,
  MAX_ELEV_GAIN_M,
  MAX_AVG_SPEED_KMH_BY_TYPE,
  DURATION_WINDOW_TOLERANCE_SEC,
  SPEED_CHECK_MIN_DISTANCE_KM,
  MAX_DISTANCE_OVER_PATH_RATIO,
} as const
