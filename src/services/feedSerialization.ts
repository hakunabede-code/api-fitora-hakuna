import type { Prisma, UserType } from '@prisma/client'

/** Prisma select shared by feed + profile post lists (`route` thinned before JSON). */
export const feedListActivitySelect = {
  id: true,
  userId: true,
  isPublic: true,
  title: true,
  type: true,
  distance: true,
  duration: true,
  calories: true,
  elevGain: true,
  startedAt: true,
  route: true,
} as const satisfies Prisma.ActivitySelect

export type FeedListActivityRow = Prisma.ActivityGetPayload<{
  select: typeof feedListActivitySelect
}>

export function activityCanOpenDetail(
  activity: FeedListActivityRow | null | undefined,
  viewerUserId: string,
): boolean {
  if (!activity) return false
  return activity.isPublic || activity.userId === viewerUserId
}

/** Flattens profile picture for feed/post list payloads (drops `documents[]`). */
export function toPostAuthorUser<
  T extends {
    userId: string
    username: string
    name: string | null
    type: UserType
    documents: { fileUrl: string | null }[]
  },
>(user: T) {
  const { documents, ...rest } = user
  return {
    ...rest,
    profilePictureUrl: documents?.[0]?.fileUrl ?? null,
  }
}

const DEFAULT_FEED_ROUTE_MAX_POINTS = 240

function parseLatLngTuples(raw: unknown[]): [number, number][] {
  const out: [number, number][] = []
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue
    const lat = Number(pt[0])
    const lng = Number(pt[1])
    if (Number.isFinite(lat) && Number.isFinite(lng)) out.push([lat, lng])
  }
  return out
}

function downsampleLatLngPath(points: [number, number][], maxPoints: number): [number, number][] {
  if (points.length <= maxPoints) return points
  const n = points.length
  const target = maxPoints
  const out: [number, number][] = []
  for (let i = 0; i < target; i += 1) {
    const t = i / (target - 1)
    const idx = Math.min(n - 1, Math.round(t * (n - 1)))
    const p = points[idx]!
    out.push([p[0], p[1]])
  }
  out[0] = points[0]!
  out[out.length - 1] = points[n - 1]!
  return out
}

/**
 * Feed-safe `activity.route` JSON: keeps id/name/source hints and caps GPS arrays
 * so list endpoints stay responsive.
 */
export function thinActivityRouteForFeedJson(
  route: Prisma.JsonValue | null | undefined,
  maxPathPoints = DEFAULT_FEED_ROUTE_MAX_POINTS,
): Prisma.JsonValue | null {
  if (route == null) return null
  if (typeof route !== 'object' || Array.isArray(route)) return route
  const o = route as Record<string, unknown>
  const next: Record<string, unknown> = {}

  for (const k of ['routeId', 'id', 'name', 'source'] as const) {
    const v = o[k]
    if (typeof v === 'string') next[k] = v
  }

  for (const key of ['path', 'routePath', 'trackedPath'] as const) {
    const v = o[key]
    if (!Array.isArray(v)) continue
    const pts = parseLatLngTuples(v)
    if (pts.length >= 2) {
      next[key] = downsampleLatLngPath(pts, maxPathPoints)
    }
  }

  return Object.keys(next).length ? (next as Prisma.JsonObject) : null
}

export function serializeActivityForFeedList<
  A extends { route: Prisma.JsonValue | null } | null,
>(activity: A): A {
  if (!activity) return activity
  return {
    ...activity,
    route: thinActivityRouteForFeedJson(activity.route),
  } as A
}

/** Feed/profile post activity: thinned route + whether viewer may open `/activities/:id`. */
export function serializeActivityForFeedWithViewer<
  A extends FeedListActivityRow | null,
>(activity: A, viewerUserId: string) {
  if (!activity) return null
  const canOpenDetail = activityCanOpenDetail(activity, viewerUserId)
  const { isPublic: _isPublic, userId: _userId, ...rest } = activity
  void _isPublic
  void _userId
  return {
    ...serializeActivityForFeedList(rest as A),
    canOpenDetail,
  }
}
