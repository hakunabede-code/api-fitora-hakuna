import { describe, expect, it } from 'vitest'
import { extractRoutePath, haversineMeters, routePathDistanceKm } from './routeGeometry.js'

// Kuala Lumpur, roughly. 0.001° of latitude is ~111 m anywhere on Earth.
const KL: [number, number] = [3.139, 101.6869]

describe('haversineMeters', () => {
  it('is zero for the same point', () => {
    expect(haversineMeters(KL, KL)).toBe(0)
  })

  it('measures ~111 m per 0.001° of latitude', () => {
    const d = haversineMeters(KL, [KL[0] + 0.001, KL[1]])
    expect(d).toBeGreaterThan(105)
    expect(d).toBeLessThan(117)
  })

  it('is symmetric', () => {
    const b: [number, number] = [3.2, 101.7]
    expect(haversineMeters(KL, b)).toBeCloseTo(haversineMeters(b, KL), 6)
  })

  it('handles antipodal-ish spans without NaN', () => {
    const d = haversineMeters([0, 0], [0, 180])
    expect(Number.isFinite(d)).toBe(true)
    expect(d).toBeGreaterThan(19_000_000)
  })
})

describe('routePathDistanceKm', () => {
  it('is zero for an empty or single-point path', () => {
    expect(routePathDistanceKm([])).toBe(0)
    expect(routePathDistanceKm([KL])).toBe(0)
  })

  it('sums consecutive legs', () => {
    const path: [number, number][] = [
      [3.139, 101.6869],
      [3.14, 101.6869],
      [3.141, 101.6869],
    ]
    // Two legs of ~111 m each.
    expect(routePathDistanceKm(path)).toBeGreaterThan(0.2)
    expect(routePathDistanceKm(path)).toBeLessThan(0.24)
  })
})

describe('extractRoutePath', () => {
  it('reads the path out of the route payload', () => {
    expect(extractRoutePath({ name: 'Free run', path: [KL, [3.14, 101.687]] })).toHaveLength(2)
  })

  it('returns empty for shapes it does not recognise', () => {
    for (const bad of [null, undefined, 'nope', 42, {}, { path: 'nope' }, { path: {} }]) {
      expect(extractRoutePath(bad)).toEqual([])
    }
  })

  /** A malformed path must measure as "cannot measure", never as a real length. */
  it('drops malformed coordinates rather than throwing', () => {
    const out = extractRoutePath({
      path: [
        KL,
        [Number.NaN, 101.687],
        [200, 101.687], // latitude out of range
        ['3.14', '101.687'],
        null,
        [3.14, 101.687],
      ],
    })
    expect(out).toEqual([KL, [3.14, 101.687]])
  })

  it('ignores extra elements on a coordinate tuple', () => {
    expect(extractRoutePath({ path: [[3.139, 101.6869, 25]] })).toEqual([[3.139, 101.6869]])
  })
})
