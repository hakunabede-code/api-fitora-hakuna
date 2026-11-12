import { describe, expect, it } from 'vitest'
import { thinActivityRouteForFeedJson } from './feedSerialization.js'

/** What a feed shows of a route: the owner sees it all, others see it without its ends. */

const START: [number, number] = [2.8172, 101.5003] // Banting
// A brisk walk round a compound: 2.5 km of laps, never more than ~150 m from the gate.
const laps: [number, number][] = Array.from({ length: 120 }, (_, i) => {
  const a = (i / 30) * 2 * Math.PI
  return [START[0] + 0.0012 * Math.sin(a), START[1] + 0.0012 * (1 - Math.cos(a)) * 0.5]
})
// A 2 km out-and-on run north: plenty survives past the trimmed ends.
const line: [number, number][] = Array.from({ length: 181 }, (_, i) => [START[0] + i * 0.0001, START[1]])

const route = (path: [number, number][]) => ({ routeId: 'free-run', name: 'Free run', source: 'tracking-complete', path })

describe('thinActivityRouteForFeedJson', () => {
  it('shows the owner their whole route', () => {
    const out = thinActivityRouteForFeedJson(route(laps)) as Record<string, unknown>
    expect((out.path as unknown[]).length).toBeGreaterThan(2)
    expect(out.privacyHidden).toBeUndefined()
  })

  it('tells others a route near its start all the way round is hidden, not missing', () => {
    const out = thinActivityRouteForFeedJson(route(laps), undefined, 'activity-1') as Record<string, unknown>
    expect(out.path).toBeUndefined()
    expect(out.privacyHidden).toBe(true)
    expect(out.routeId).toBe('free-run')
  })

  it('shows others the middle of a longer route, with no flag', () => {
    const out = thinActivityRouteForFeedJson(route(line), undefined, 'activity-1') as Record<string, unknown>
    expect((out.path as unknown[]).length).toBeGreaterThanOrEqual(2)
    expect(out.privacyHidden).toBeUndefined()
  })

  it('does not flag a route that never had points', () => {
    const out = thinActivityRouteForFeedJson({ routeId: 'free-run', name: 'Free run' }, undefined, 'activity-1') as Record<string, unknown>
    expect(out.privacyHidden).toBeUndefined()
  })
})
