/**
 * Server-side measurement of a submitted GPS route.
 *
 * The bounds in `activities.validation.ts` reject *impossible* numbers. This
 * adds a check against the geometry the client actually submitted, so a claimed
 * distance has to be supported by the track that came with it.
 *
 * **What this does not do.** Anyone willing to synthesise a plausible path can
 * still submit a fabricated run — no server-side check can distinguish a
 * well-formed forgery from a real GPS trace. What it stops is the cheap version:
 * posting a large `distance` with an empty, stubbed, or obviously too-short
 * path.
 */

const EARTH_RADIUS_M = 6_371_000

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180
}

function isLatLng(v: unknown): v is [number, number] {
  return (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    v[0] >= -90 &&
    v[0] <= 90 &&
    v[1] >= -180 &&
    v[1] <= 180
  )
}

export function haversineMeters(
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const dLat = toRadians(b[0] - a[0])
  const dLng = toRadians(b[1] - a[1])
  const lat1 = toRadians(a[0])
  const lat2 = toRadians(b[0])

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)

  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Pull the coordinate list out of the free-form `route` JSON. Returns an empty
 * array for any shape we do not recognise — a missing or unreadable path means
 * "cannot measure", never "distance is zero".
 */
export function extractRoutePath(route: unknown): [number, number][] {
  if (typeof route !== 'object' || route === null) return []
  const candidate = (route as Record<string, unknown>).path
  if (!Array.isArray(candidate)) return []
  return candidate.filter(isLatLng).map(([lat, lng]) => [lat, lng] as [number, number])
}

/** Total length of a coordinate list, in kilometres. */
export function routePathDistanceKm(path: readonly [number, number][]): number {
  if (path.length < 2) return 0
  let meters = 0
  for (let i = 1; i < path.length; i += 1) {
    meters += haversineMeters(path[i - 1]!, path[i]!)
  }
  return meters / 1000
}
