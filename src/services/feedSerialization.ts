import type { Prisma, UserType } from '@prisma/client'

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

/** Keeps preset / id hints for feed maps; drops heavy GPS paths. */
export function pruneActivityRouteForFeedJson(route: Prisma.JsonValue): Prisma.JsonValue {
  if (route == null) return null
  if (typeof route !== 'object' || Array.isArray(route)) return route
  const o = route as Record<string, unknown>
  const next: Record<string, unknown> = {}
  if (typeof o.routeId === 'string') next.routeId = o.routeId
  else if (typeof o.id === 'string') next.id = o.id
  if (typeof o.name === 'string') next.name = o.name
  return Object.keys(next).length ? (next as Prisma.JsonObject) : null
}
