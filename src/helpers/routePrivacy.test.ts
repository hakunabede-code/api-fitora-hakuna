import { describe, expect, it } from 'vitest'
import { haversineMeters } from './routeGeometry.js'
import {
  ROUTE_PRIVACY_MIN_RADIUS_M,
  mapVisibilityOf,
  routePrivacyRadiusMeters,
  trimRoutePathEnds,
} from './routePrivacy.js'

// A straight 2 km line north from central KL, one point every ~11 m.
const HOME: [number, number] = [3.139, 101.6869]
const line: [number, number][] = Array.from({ length: 181 }, (_, i) => [HOME[0] + i * 0.0001, HOME[1]])

describe('routePrivacyRadiusMeters', () => {
  it('stays within 200–299 m', () => {
    for (const id of ['a', 'b', 'cmabc123', '00000000-0000-0000-0000-000000000000', '']) {
      const r = routePrivacyRadiusMeters(id)
      expect(r).toBeGreaterThanOrEqual(ROUTE_PRIVACY_MIN_RADIUS_M)
      expect(r).toBeLessThan(300)
    }
  })

  it('is stable per activity and varies between activities', () => {
    expect(routePrivacyRadiusMeters('act-1')).toBe(routePrivacyRadiusMeters('act-1'))
    const radii = new Set(['act-1', 'act-2', 'act-3', 'act-4', 'act-5'].map(routePrivacyRadiusMeters))
    expect(radii.size).toBeGreaterThan(1)
  })
})

describe('trimRoutePathEnds', () => {
  it('removes everything within the radius of the start and the finish', () => {
    const out = trimRoutePathEnds(line, 250)
    expect(out.length).toBeGreaterThan(2)
    expect(haversineMeters(HOME, out[0]!)).toBeGreaterThan(240)
    expect(haversineMeters(line[line.length - 1]!, out[out.length - 1]!)).toBeGreaterThan(240)
  })

  it('hides the shared start/finish of a loop', () => {
    const loop: [number, number][] = [...line, ...[...line].reverse()]
    const out = trimRoutePathEnds(loop, 250)
    for (const p of out) expect(haversineMeters(HOME, p)).toBeGreaterThan(240)
  })

  it('rounds to 4 decimals', () => {
    const jittered = line.map(([a, b]) => [a + 0.0000123, b + 0.0000456] as [number, number])
    for (const [a, b] of trimRoutePathEnds(jittered, 200)) {
      expect(a).toBeCloseTo(Math.round(a * 1e4) / 1e4, 10)
      expect(b).toBeCloseTo(Math.round(b * 1e4) / 1e4, 10)
    }
  })

  it('returns nothing for a route shorter than both radii', () => {
    expect(trimRoutePathEnds(line.slice(0, 30), 200)).toEqual([])
    expect(trimRoutePathEnds([HOME], 200)).toEqual([])
  })
})

describe('mapVisibilityOf', () => {
  it('reads the choice saved on a route', () => {
    expect(mapVisibilityOf({ path: [], mapVisibility: 'ends' })).toBe('ends')
    expect(mapVisibilityOf({ path: [], mapVisibility: 'hidden' })).toBe('hidden')
    expect(mapVisibilityOf({ path: [], mapVisibility: 'full' })).toBe('full')
  })

  it('shows the whole route when nothing was chosen, as for activities saved before the choice', () => {
    expect(mapVisibilityOf({ path: [] })).toBe('full')
    expect(mapVisibilityOf({ mapVisibility: 'everyone' })).toBe('full')
    expect(mapVisibilityOf(null)).toBe('full')
    expect(mapVisibilityOf([])).toBe('full')
  })
})
