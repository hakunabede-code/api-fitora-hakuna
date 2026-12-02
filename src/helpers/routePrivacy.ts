import { haversineMeters } from './routeGeometry.js'

/**
 * How much of a route people other than its owner see. The owner picks it per
 * activity (`route.mapVisibility`), as on Strava:
 *
 * - `full`: the whole line. The default, and what an activity saved before the
 *   choice existed shows.
 * - `ends`: the line without its start and finish (below).
 * - `hidden`: no line at all.
 *
 * The owner always sees the whole route.
 */
export const MAP_VISIBILITY_VALUES = ['full', 'ends', 'hidden'] as const
export type MapVisibility = (typeof MAP_VISIBILITY_VALUES)[number]

/** The choice saved on a route; anything else, missing included, means `full`. */
export function mapVisibilityOf(route: unknown): MapVisibility {
  if (!route || typeof route !== 'object' || Array.isArray(route)) return 'full'
  const v = (route as Record<string, unknown>).mapVisibility
  return MAP_VISIBILITY_VALUES.includes(v as MapVisibility) ? (v as MapVisibility) : 'full'
}

/**
 * Hiding the start and finish (`ends`).
 *
 * A run usually starts and ends at the runner's front door, so a raw GPS track
 * is a home address. When the owner chose `ends`, for others we:
 *
 * 1. drop every leading point inside a radius of the start, and every trailing
 *    point inside a radius of the finish;
 * 2. round what remains to 4 decimals (~11 m), so the cut edge is not exact.
 *
 * The radius is 200–299 m, fixed per activity (derived from its id). A fixed
 * radius for everyone would let several routes from one doorstep be
 * triangulated back to the centre of the circle their cut ends sit on.
 */

export const ROUTE_PRIVACY_MIN_RADIUS_M = 200
const ROUTE_PRIVACY_JITTER_M = 100
const ROUTE_PRIVACY_DECIMALS = 4

/** Deterministic 200–299 m radius for one activity (FNV-1a over its id). */
export function routePrivacyRadiusMeters(seed: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return ROUTE_PRIVACY_MIN_RADIUS_M + ((h >>> 0) % ROUTE_PRIVACY_JITTER_M)
}

function roundCoord(v: number): number {
  const f = 10 ** ROUTE_PRIVACY_DECIMALS
  return Math.round(v * f) / f
}

/**
 * Trim both ends of a path to outside `radiusM` of its first and last point.
 * Returns `[]` when too little survives to draw a line — a short loop around
 * the block reveals nothing once its ends are gone, and showing it would.
 */
export function trimRoutePathEnds(
  points: readonly [number, number][],
  radiusM: number,
): [number, number][] {
  if (points.length < 2) return []
  const start = points[0]!
  const finish = points[points.length - 1]!

  let from = 0
  while (from < points.length && haversineMeters(start, points[from]!) <= radiusM) from += 1
  let to = points.length - 1
  while (to >= from && haversineMeters(finish, points[to]!) <= radiusM) to -= 1

  if (to - from + 1 < 2) return []

  const out: [number, number][] = []
  for (let i = from; i <= to; i += 1) {
    const p = points[i]!
    const next: [number, number] = [roundCoord(p[0]), roundCoord(p[1])]
    const prev = out[out.length - 1]
    if (prev && prev[0] === next[0] && prev[1] === next[1]) continue
    out.push(next)
  }
  return out.length >= 2 ? out : []
}
