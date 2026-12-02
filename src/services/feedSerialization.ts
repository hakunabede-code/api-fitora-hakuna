import type { Prisma, UserType } from '@prisma/client'
import { mapVisibilityOf, routePrivacyRadiusMeters, trimRoutePathEnds } from '../helpers/routePrivacy.js'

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

/** Point cap for a non-owner's activity detail map (feed lists use the default). */
export const DETAIL_ROUTE_MAX_POINTS = 1000

/**
 * Feed-safe `activity.route` JSON: keeps id/name/source hints and caps GPS arrays
 * so list endpoints stay responsive.
 *
 * Pass `privacySeed` (the activity id) whenever the viewer is not the owner: the
 * owner's map choice then applies (`route.mapVisibility`, see
 * `helpers/routePrivacy.ts`): the whole line, the line without its ends, or none.
 * When a route was recorded but nothing of it is shown to this viewer (hidden, or
 * wholly near its start and finish), `privacyHidden: true` tells the app the line
 * is hidden, not missing; `mapVisibility` says which choice hid it.
 */
export function thinActivityRouteForFeedJson(
  route: Prisma.JsonValue | null | undefined,
  maxPathPoints = DEFAULT_FEED_ROUTE_MAX_POINTS,
  privacySeed?: string,
): Prisma.JsonValue | null {
  if (route == null) return null
  if (typeof route !== 'object' || Array.isArray(route)) return route
  const o = route as Record<string, unknown>
  const next: Record<string, unknown> = {}

  for (const k of ['routeId', 'id', 'name', 'source'] as const) {
    const v = o[k]
    if (typeof v === 'string') next[k] = v
  }
  const visibility = mapVisibilityOf(o)
  if (o.mapVisibility !== undefined) next.mapVisibility = visibility

  let recorded = false
  let shown = false
  for (const key of ['path', 'routePath', 'trackedPath'] as const) {
    const v = o[key]
    if (!Array.isArray(v)) continue
    const parsed = parseLatLngTuples(v)
    if (parsed.length >= 2) recorded = true
    if (privacySeed !== undefined && visibility === 'hidden') continue
    const pts =
      privacySeed === undefined || visibility === 'full'
        ? parsed
        : trimRoutePathEnds(parsed, routePrivacyRadiusMeters(privacySeed))
    if (pts.length >= 2) {
      next[key] = downsampleLatLngPath(pts, maxPathPoints)
      shown = true
    }
  }
  if (recorded && !shown) next.privacyHidden = true

  return Object.keys(next).length ? (next as Prisma.JsonObject) : null
}

export function serializeActivityForFeedList<
  A extends { route: Prisma.JsonValue | null } | null,
>(activity: A, privacySeed?: string): A {
  if (!activity) return activity
  return {
    ...activity,
    route: thinActivityRouteForFeedJson(activity.route, DEFAULT_FEED_ROUTE_MAX_POINTS, privacySeed),
  } as A
}

/** Feed/profile post activity: thinned route + whether viewer may open `/activities/:id`. */
export function serializeActivityForFeedWithViewer<
  A extends FeedListActivityRow | null,
>(activity: A, viewerUserId: string) {
  if (!activity) return null
  const canOpenDetail = activityCanOpenDetail(activity, viewerUserId)
  const isOwner = activity.userId === viewerUserId
  const { isPublic: _isPublic, userId: _userId, ...rest } = activity
  void _isPublic
  void _userId
  return {
    ...serializeActivityForFeedList(rest as A, isOwner ? undefined : activity.id),
    canOpenDetail,
  }
}
