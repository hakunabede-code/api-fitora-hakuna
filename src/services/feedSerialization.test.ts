import { describe, expect, it } from 'vitest'
import { thinActivityRouteForFeedJson } from './feedSerialization.js'

/**
 * What a feed shows of a route: the owner sees it all; others see what the owner
 * chose (`mapVisibility`): the whole line (also when nothing was chosen), the line
 * without its ends, or none.
 */

const START: [number, number] = [2.8172, 101.5003] // Banting
// A brisk walk round a compound: 2.5 km of laps, never more than ~150 m from the gate.
const laps: [number, number][] = Array.from({ length: 120 }, (_, i) => {
  const a = (i / 30) * 2 * Math.PI
  return [START[0] + 0.0012 * Math.sin(a), START[1] + 0.0012 * (1 - Math.cos(a)) * 0.5]
})
// A 2 km out-and-on run north: plenty survives past the trimmed ends.
const line: [number, number][] = Array.from({ length: 181 }, (_, i) => [START[0] + i * 0.0001, START[1]])

const route = (path: [number, number][], mapVisibility?: string) => ({
  routeId: 'free-run',
  name: 'Free run',
  source: 'tracking-complete',
  path,
  ...(mapVisibility ? { mapVisibility } : {}),
})
const paths = (out: Record<string, unknown>) => out.path as [number, number][] | undefined

describe('thinActivityRouteForFeedJson', () => {
  it('shows the owner their whole route, whatever they chose for others', () => {
    for (const choice of [undefined, 'full', 'ends', 'hidden']) {
      const out = thinActivityRouteForFeedJson(route(laps, choice)) as Record<string, unknown>
      expect(paths(out)!.length).toBeGreaterThan(2)
      expect(out.privacyHidden).toBeUndefined()
    }
  })

  it('shows others the whole route when nothing was chosen (activities from before the choice)', () => {
    const out = thinActivityRouteForFeedJson(route(laps), undefined, 'activity-1') as Record<string, unknown>
    expect(paths(out)![0]).toEqual(laps[0])
    expect(out.privacyHidden).toBeUndefined()
    expect(out.mapVisibility).toBeUndefined()
  })

  it('shows others the whole route when the owner chose full', () => {
    const out = thinActivityRouteForFeedJson(route(laps, 'full'), undefined, 'activity-1') as Record<string, unknown>
    expect(paths(out)![0]).toEqual(laps[0])
    expect(out.mapVisibility).toBe('full')
  })

  it('with ends hidden, tells others a route near its start all the way round is hidden, not missing', () => {
    const out = thinActivityRouteForFeedJson(route(laps, 'ends'), undefined, 'activity-1') as Record<string, unknown>
    expect(out.path).toBeUndefined()
    expect(out.privacyHidden).toBe(true)
    expect(out.mapVisibility).toBe('ends')
    expect(out.routeId).toBe('free-run')
  })

  it('with ends hidden, shows others the middle of a longer route, with no flag', () => {
    const out = thinActivityRouteForFeedJson(route(line, 'ends'), undefined, 'activity-1') as Record<string, unknown>
    expect(paths(out)!.length).toBeGreaterThanOrEqual(2)
    expect(paths(out)![0]).not.toEqual(line[0])
    expect(out.privacyHidden).toBeUndefined()
  })

  it('with the map hidden, shows others no line at all, even a long one', () => {
    const out = thinActivityRouteForFeedJson(route(line, 'hidden'), undefined, 'activity-1') as Record<string, unknown>
    expect(out.path).toBeUndefined()
    expect(out.privacyHidden).toBe(true)
    expect(out.mapVisibility).toBe('hidden')
  })

  it('does not flag a route that never had points', () => {
    const out = thinActivityRouteForFeedJson({ routeId: 'free-run', name: 'Free run' }, undefined, 'activity-1') as Record<string, unknown>
    expect(out.privacyHidden).toBeUndefined()
  })
})
