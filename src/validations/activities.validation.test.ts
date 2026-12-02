import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_LIMITS,
  createActivityBodySchema,
  updateActivityBodySchema,
} from './activities.validation.js'

/**
 * `leaderboard.service.ts` sums `activities.distance_km` straight from these
 * rows, so this schema is the only thing standing between the public
 * leaderboard and an arbitrary number posted by a client.
 */

const HOUR_AGO = new Date(Date.now() - 60 * 60 * 1000)
const NOW = new Date()

function body(over: Record<string, unknown> = {}) {
  return {
    type: 'RUNNING',
    title: 'Morning run',
    distance: 10,
    duration: 3600,
    calories: 600,
    avgPace: 6,
    avgSpeed: 10,
    elevGain: 50,
    route: { name: 'Free run', path: [] },
    splits: null,
    isPublic: true,
    startedAt: HOUR_AGO.toISOString(),
    endedAt: NOW.toISOString(),
    ...over,
  }
}

function reason(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((i) => i.message).join(' | ') ?? ''
}

describe('accepts real sessions', () => {
  it('a 10 km hour-long run', () => {
    expect(createActivityBodySchema.safeParse(body()).success).toBe(true)
  })

  it('an elite marathon pace (~21 km/h) — must not be rejected', () => {
    // The window has to span the claimed duration, same as a real client sends.
    const start = new Date(Date.now() - 7200 * 1000)
    const res = createActivityBodySchema.safeParse(
      body({
        distance: 42.2,
        duration: 7200,
        avgSpeed: 21.1,
        avgPace: 2.84,
        startedAt: start.toISOString(),
        endedAt: NOW.toISOString(),
      }),
    )
    expect(res.success).toBe(true)
  })

  it('a fast descent on a bike', () => {
    const res = createActivityBodySchema.safeParse(
      body({ type: 'CYCLING', distance: 80, duration: 3600, avgSpeed: 80 }),
    )
    expect(res.success).toBe(true)
  })

  it('a slow walk', () => {
    const res = createActivityBodySchema.safeParse(
      body({ type: 'WALKING', distance: 2, duration: 3600, avgSpeed: 2, avgPace: 30 }),
    )
    expect(res.success).toBe(true)
  })

  it('paused sessions, where moving time is shorter than the window', () => {
    const res = createActivityBodySchema.safeParse(body({ duration: 1800, distance: 5 }))
    expect(res.success).toBe(true)
  })
})

describe('leaderboard integrity', () => {
  it('rejects the trivial exploit: a huge distance', () => {
    const res = createActivityBodySchema.safeParse(body({ distance: 999_999 }))
    expect(res.success).toBe(false)
    expect(reason(res)).toMatch(/Distance must be/)
  })

  it('rejects a distance that is impossible in the time claimed', () => {
    // 100 km in 5 minutes = 1200 km/h.
    const res = createActivityBodySchema.safeParse(
      body({ distance: 100, duration: 300 }),
    )
    expect(res.success).toBe(false)
    expect(reason(res)).toMatch(/km\/h average/)
  })

  it('applies a tighter ceiling to walking than to cycling', () => {
    const asWalk = createActivityBodySchema.safeParse(
      body({ type: 'WALKING', distance: 60, duration: 3600 }),
    )
    const asCycle = createActivityBodySchema.safeParse(
      body({ type: 'CYCLING', distance: 60, duration: 3600 }),
    )
    expect(asWalk.success).toBe(false) // 60 km/h on foot
    expect(asCycle.success).toBe(true) // 60 km/h on a bike is a real descent
  })

  it('rejects distance just over the per-sport ceiling', () => {
    const cap = ACTIVITY_LIMITS.MAX_AVG_SPEED_KMH_BY_TYPE.RUNNING
    const res = createActivityBodySchema.safeParse(
      body({ distance: cap + 1, duration: 3600 }),
    )
    expect(res.success).toBe(false)
  })

  it('accepts distance exactly at the per-sport ceiling', () => {
    const cap = ACTIVITY_LIMITS.MAX_AVG_SPEED_KMH_BY_TYPE.RUNNING
    const res = createActivityBodySchema.safeParse(
      body({ distance: cap, duration: 3600, avgSpeed: cap }),
    )
    expect(res.success).toBe(true)
  })
})

describe('short sessions are not falsely rejected', () => {
  it('accepts a 10 m walk that computes to an absurd ratio', () => {
    // The client can save from 10 m; one noisy second implies ~36 km/h.
    const start = new Date(Date.now() - 1000)
    const res = createActivityBodySchema.safeParse(
      body({
        type: 'WALKING',
        distance: 0.01,
        duration: 1,
        startedAt: start.toISOString(),
        endedAt: NOW.toISOString(),
      }),
    )
    expect(res.success).toBe(true)
  })

  it('still applies the ratio check once distance is meaningful', () => {
    const res = createActivityBodySchema.safeParse(
      body({
        type: 'WALKING',
        distance: ACTIVITY_LIMITS.SPEED_CHECK_MIN_DISTANCE_KM,
        duration: 1,
      }),
    )
    expect(res.success).toBe(false)
  })

  it('a tiny distance cannot be used to smuggle a big one', () => {
    // The exemption only covers sub-50 m payloads, which cannot move a leaderboard.
    const res = createActivityBodySchema.safeParse(
      body({ type: 'WALKING', distance: 500, duration: 1 }),
    )
    expect(res.success).toBe(false)
  })
})

describe('absolute ceilings', () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['duration over 24 h', { duration: ACTIVITY_LIMITS.MAX_DURATION_SEC + 1 }],
    ['calories', { calories: ACTIVITY_LIMITS.MAX_CALORIES + 1 }],
    ['elevation gain', { elevGain: ACTIVITY_LIMITS.MAX_ELEV_GAIN_M + 1 }],
    ['average speed', { avgSpeed: 500 }],
    ['average pace', { avgPace: 10_000 }],
    ['negative distance', { distance: -5 }],
    ['zero distance', { distance: 0 }],
    ['negative calories', { calories: -1 }],
  ]

  for (const [name, over] of cases) {
    it(`rejects ${name}`, () => {
      expect(createActivityBodySchema.safeParse(body(over)).success).toBe(false)
    })
  }
})

describe('time window consistency', () => {
  it('rejects endedAt before startedAt', () => {
    const res = createActivityBodySchema.safeParse(
      body({ startedAt: NOW.toISOString(), endedAt: HOUR_AGO.toISOString() }),
    )
    expect(res.success).toBe(false)
    expect(reason(res)).toMatch(/endedAt must be after startedAt/)
  })

  it('rejects a zero-length window', () => {
    const stamp = NOW.toISOString()
    const res = createActivityBodySchema.safeParse(
      body({ startedAt: stamp, endedAt: stamp }),
    )
    expect(res.success).toBe(false)
  })

  it('rejects moving time longer than the elapsed window', () => {
    // 10-minute window, but claims a 2-hour session.
    const start = new Date(Date.now() - 10 * 60 * 1000)
    const res = createActivityBodySchema.safeParse(
      body({ startedAt: start.toISOString(), endedAt: NOW.toISOString(), duration: 7200 }),
    )
    expect(res.success).toBe(false)
    expect(reason(res)).toMatch(/longer than the time between/)
  })

  it('tolerates small rounding between the timer and the timestamps', () => {
    const start = new Date(Date.now() - 3600 * 1000)
    const res = createActivityBodySchema.safeParse(
      body({
        startedAt: start.toISOString(),
        endedAt: NOW.toISOString(),
        duration: 3600 + ACTIVITY_LIMITS.DURATION_WINDOW_TOLERANCE_SEC - 1,
      }),
    )
    expect(res.success).toBe(true)
  })

  it('rejects a session starting in the future', () => {
    const future = new Date(Date.now() + 60 * 60 * 1000)
    const later = new Date(future.getTime() + 60_000)
    const res = createActivityBodySchema.safeParse(
      body({ startedAt: future.toISOString(), endedAt: later.toISOString(), duration: 60 }),
    )
    expect(res.success).toBe(false)
    expect(reason(res)).toMatch(/cannot be in the future/)
  })

  it('tolerates modest client clock skew', () => {
    const slightlyAhead = new Date(Date.now() + 60_000)
    const later = new Date(slightlyAhead.getTime() + 60_000)
    const res = createActivityBodySchema.safeParse(
      body({
        startedAt: slightlyAhead.toISOString(),
        endedAt: later.toISOString(),
        duration: 60,
        distance: 0.2,
      }),
    )
    expect(res.success).toBe(true)
  })
})

describe('claimed distance must be supported by the submitted track', () => {
  /** ~111 m per 0.001 degree of latitude. 90 steps ≈ 10 km. */
  function trackKm(km: number) {
    const steps = Math.max(2, Math.round((km * 1000) / 111))
    return Array.from({ length: steps }, (_, i) => [3.139 + i * 0.001, 101.6869])
  }

  it('accepts a distance matching its track', () => {
    const res = createActivityBodySchema.safeParse(
      body({ distance: 10, route: { name: 'Free run', path: trackKm(10) } }),
    )
    expect(res.success).toBe(true)
  })

  it('rejects a large distance attached to a tiny track', () => {
    const res = createActivityBodySchema.safeParse(
      body({ distance: 40, duration: 3600, route: { name: 'x', path: trackKm(0.2) } }),
    )
    expect(res.success).toBe(false)
    expect(reason(res)).toMatch(/not supported by the submitted route/)
  })

  /**
   * The client downsamples to 150 points before sending, which cuts corners and
   * under-reports. The tolerance has to absorb that without complaining.
   */
  it('tolerates a track that under-reports from downsampling', () => {
    const res = createActivityBodySchema.safeParse(
      body({ distance: 10, duration: 3600, route: { name: 'x', path: trackKm(4) } }),
    )
    expect(res.success).toBe(true)
  })

  it('skips the check when no usable path was submitted', () => {
    // Absent geometry means "cannot measure" — not an automatic rejection, so
    // non-GPS entry stays possible.
    for (const route of [{ name: 'manual' }, { name: 'x', path: [] }, { name: 'x', path: 'bad' }]) {
      expect(createActivityBodySchema.safeParse(body({ distance: 10, route })).success).toBe(true)
    }
  })

  it('is not fooled by a malformed path that measures as zero', () => {
    const res = createActivityBodySchema.safeParse(
      body({ distance: 10, route: { path: [[999, 999], [Number.NaN, 1]] } }),
    )
    // Nothing measurable survives the filter, so the check abstains rather than
    // rejecting — the speed and absolute ceilings still applied above.
    expect(res.success).toBe(true)
  })
})

describe('PATCH shares the same guards', () => {
  it('allows a partial update', () => {
    expect(updateActivityBodySchema.safeParse({ title: 'Renamed' }).success).toBe(true)
  })

  it('still rejects an absurd distance', () => {
    expect(updateActivityBodySchema.safeParse({ distance: 999_999 }).success).toBe(false)
  })

  it('still cross-checks when both operands are supplied', () => {
    const res = updateActivityBodySchema.safeParse({
      type: 'RUNNING',
      distance: 100,
      duration: 300,
    })
    expect(res.success).toBe(false)
  })

  it('skips cross-checks when an operand is absent', () => {
    // Distance alone cannot be speed-checked without a duration.
    expect(updateActivityBodySchema.safeParse({ distance: 40 }).success).toBe(true)
  })
})

describe('map visibility', () => {
  it('takes one of the three choices on its own', () => {
    for (const mapVisibility of ['full', 'ends', 'hidden']) {
      expect(updateActivityBodySchema.safeParse({ mapVisibility }).success).toBe(true)
    }
  })

  it('rejects anything else', () => {
    expect(updateActivityBodySchema.safeParse({ mapVisibility: 'everyone' }).success).toBe(false)
  })
})
