import { Prisma, type NotificationType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { broadcastRealtime } from '../helpers/realtimeBroadcast.js'
import { REALTIME_EVENTS } from '../constants/realtime-events.js'
import { resolvePublicWebBaseForEmailLinks } from '../helpers/frontendOrigin.js'
import logger from '../config/logger.js'
import { stripCommentReplyMeta } from '../helpers/comment-content.js'
import { sendWebPushToUser } from './push/push.service.js'
import { isPushNotificationEnabled } from './notification-preferences.service.js'
import { profilePictureDocs } from './auth/userPayload.js'
import { resolveProfilePicturePublicUrl } from './storage/storage.service.js'
import { thinActivityRouteForFeedJson } from './feedSerialization.js'
import { batchResolvePostImageUrls } from './postImageUrl.service.js'

const actorSelect = {
  userId: true,
  username: true,
  name: true,
  documents: profilePictureDocs,
} as const

/** A notification's post, small enough for a thumbnail beside the row. */
export type NotificationPostPreview = {
  imageUrl: string | null
  /** A few points of the activity's route, for a route post without a photo. */
  route: [number, number][] | null
}

export type NotificationDto = {
  id: string
  type: 'like' | 'comment' | 'follow' | 'message' | 'leaderboard'
  title: string
  body: string
  read: boolean
  createdAt: string
  postId: string | null
  commentId: string | null
  roomId: string | null
  actorUserId: string | null
  actorUsername: string | null
  actorName: string | null
  actorProfilePictureUrl: string | null
  /** Null until `withNotificationExtras` fills it (and for posts the viewer may not see). */
  postPreview: NotificationPostPreview | null
  /** Whether the viewer follows the actor, and the actor the viewer: Follow back or Message. */
  viewerFollowsActor: boolean | null
  actorFollowsViewer: boolean | null
}

function mapTypeToClient(type: NotificationType): NotificationDto['type'] {
  switch (type) {
    case 'LIKE':
      return 'like'
    case 'COMMENT':
      return 'comment'
    case 'FOLLOW':
      return 'follow'
    case 'MESSAGE':
      return 'message'
    case 'LEADERBOARD':
      return 'leaderboard'
    default:
      return 'like'
  }
}

function mapTypeToRealtimeEvent(type: NotificationType): string | null {
  switch (type) {
    case 'LIKE':
      return REALTIME_EVENTS.NOTIF_LIKE
    case 'COMMENT':
      return REALTIME_EVENTS.NOTIF_COMMENT
    case 'FOLLOW':
      return REALTIME_EVENTS.NOTIF_FOLLOW
    case 'MESSAGE':
      return REALTIME_EVENTS.NOTIF_MESSAGE
    case 'LEADERBOARD':
      return REALTIME_EVENTS.NOTIF_LEADERBOARD
    default:
      return null
  }
}

export function actorDisplayLabel(user: {
  username?: string | null
  name?: string | null
}): string {
  const u = user.username?.trim()
  if (u) return u
  const n = user.name?.trim()
  if (n) return n
  return 'Someone'
}

function serializeNotification(row: {
  id: string
  type: NotificationType
  title: string
  body: string
  read: boolean
  createdAt: Date
  postId: string | null
  commentId: string | null
  roomId: string | null
  actorUserId: string | null
  actor: {
    username: string | null
    name: string | null
    documents: { fileUrl: string | null; filePath: string }[]
  } | null
}): NotificationDto {
  const body =
    row.type === 'COMMENT' ? stripCommentReplyMeta(row.body) : row.body

  return {
    id: row.id,
    type: mapTypeToClient(row.type),
    title: row.title,
    body,
    read: row.read,
    createdAt: row.createdAt.toISOString(),
    postId: row.postId,
    commentId: row.commentId,
    roomId: row.roomId,
    actorUserId: row.actorUserId,
    actorUsername: row.actor?.username ?? null,
    actorName: row.actor?.name ?? null,
    actorProfilePictureUrl: resolveProfilePicturePublicUrl(row.actor?.documents[0]) ?? null,
    postPreview: null,
    viewerFollowsActor: null,
    actorFollowsViewer: null,
  }
}

const PREVIEW_ROUTE_POINTS = 32

function firstRoutePath(route: Prisma.JsonValue | null): [number, number][] | null {
  if (!route || typeof route !== 'object' || Array.isArray(route)) return null
  const o = route as Record<string, unknown>
  for (const key of ['trackedPath', 'path', 'routePath'] as const) {
    const v = o[key]
    if (Array.isArray(v) && v.length >= 2) return v as [number, number][]
  }
  return null
}

/**
 * Adds what a notification row shows beside its text: a thumbnail of the post (its photo,
 * or its route when it has no photo) and how the viewer and the actor follow each other.
 * Two queries for the whole page, whatever its size.
 */
export async function withNotificationExtras(
  viewerUserId: string,
  items: NotificationDto[],
): Promise<NotificationDto[]> {
  if (items.length === 0) return items
  const postIds = [...new Set(items.map((n) => n.postId).filter((id): id is string => !!id))]
  const actorIds = [
    ...new Set(
      items.map((n) => n.actorUserId).filter((id): id is string => !!id && id !== viewerUserId),
    ),
  ]

  const [posts, links] = await Promise.all([
    postIds.length
      ? db.post.findMany({
          // Only posts the viewer may see: their own, or public ones nobody has hidden.
          where: {
            id: { in: postIds },
            hiddenAt: null,
            OR: [{ userId: viewerUserId }, { visibility: 'PUBLIC' }],
          },
          select: { id: true, userId: true, imageUrl: true, activity: { select: { id: true, route: true } } },
        })
      : Promise.resolve([]),
    actorIds.length
      ? db.follow.findMany({
          where: {
            OR: [
              { followerId: viewerUserId, followingId: { in: actorIds } },
              { followerId: { in: actorIds }, followingId: viewerUserId },
            ],
          },
          select: { followerId: true, followingId: true },
        })
      : Promise.resolve([]),
  ])

  // A storage hiccup costs the photos, not the list.
  const images = await batchResolvePostImageUrls(posts.map((p) => p.imageUrl)).catch(
    (err: unknown) => {
      logger.warn({ err }, 'notification preview images failed')
      return posts.map(() => null)
    },
  )
  const previewByPost = new Map<string, NotificationPostPreview>()
  posts.forEach((p, i) => {
    const imageUrl = images[i]?.trim() || null
    // Someone else's route keeps its ends trimmed, as everywhere else it is shown.
    const route =
      !imageUrl && p.activity
        ? firstRoutePath(
            thinActivityRouteForFeedJson(
              p.activity.route,
              PREVIEW_ROUTE_POINTS,
              p.userId === viewerUserId ? undefined : p.activity.id,
            ),
          )
        : null
    if (imageUrl || route) previewByPost.set(p.id, { imageUrl, route })
  })

  const following = new Set(links.filter((l) => l.followerId === viewerUserId).map((l) => l.followingId))
  const followers = new Set(links.filter((l) => l.followingId === viewerUserId).map((l) => l.followerId))

  return items.map((n) => ({
    ...n,
    postPreview: n.postId ? previewByPost.get(n.postId) ?? null : null,
    viewerFollowsActor: n.actorUserId ? following.has(n.actorUserId) : null,
    actorFollowsViewer: n.actorUserId ? followers.has(n.actorUserId) : null,
  }))
}

export function notificationTargetUrl(dto: NotificationDto): string {
  const base = resolvePublicWebBaseForEmailLinks()
  if (dto.roomId) return `${base}/chat/${encodeURIComponent(dto.roomId)}`
  if (dto.postId) return `${base}/feed?post=${encodeURIComponent(dto.postId)}`
  if (dto.type === 'follow' && dto.actorUsername?.trim()) {
    return `${base}/profile/${encodeURIComponent(dto.actorUsername.trim())}`
  }
  if (dto.type === 'leaderboard') return `${base}/leaderboard`
  return `${base}/notifications`
}

async function safeBroadcastUserEvent(
  userId: string,
  event: string,
  payload: unknown,
): Promise<void> {
  await broadcastRealtime(`user-events:${userId}`, event, payload)
}

export type EmitNotificationInput = {
  recipientUserId: string
  actorUserId?: string | null
  type: NotificationType
  title: string
  body: string
  postId?: string | null
  commentId?: string | null
  roomId?: string | null
  /** Default true — set false to skip web push (e.g. bulk/system). */
  sendPush?: boolean
}

/**
 * Persist notification, fan out realtime for open clients, optional web push.
 */
export async function emitNotification(input: EmitNotificationInput) {
  const { recipientUserId, actorUserId, type, title, body, postId, commentId, roomId, sendPush } =
    input

  if (actorUserId && actorUserId === recipientUserId) return null

  const row = await db.notification.create({
    data: {
      userId: recipientUserId,
      actorUserId: actorUserId ?? null,
      type,
      title,
      body,
      postId: postId ?? null,
      commentId: commentId ?? null,
      roomId: roomId ?? null,
    },
    include: { actor: { select: actorSelect } },
  })

  const plain = serializeNotification(row)
  // The thumbnail and Follow back state are a nicety: never let them stop the notification.
  const dto = await withNotificationExtras(recipientUserId, [plain])
    .then((items) => items[0] ?? plain)
    .catch((err: unknown) => {
      logger.warn({ err, recipientUserId, type }, 'notification extras failed')
      return plain
    })
  const event = mapTypeToRealtimeEvent(type)
  if (event) {
    await safeBroadcastUserEvent(recipientUserId, event, dto)
  }

  if (sendPush !== false) {
    void isPushNotificationEnabled(recipientUserId, type).then((pushEnabled) => {
      if (!pushEnabled) return
      const pushBody = dto.body.trim() || dto.title
      return sendWebPushToUser(recipientUserId, {
        title: dto.title,
        body: pushBody,
        url: notificationTargetUrl(dto),
        icon: '/fitora-icon-nobg.png',
      })
    }).catch((err) => {
      logger.warn({ err, recipientUserId, type }, 'notification web push failed')
    })
  }

  return dto
}

/** Align MESSAGE notification read state with chat room last-read timestamps. */
async function syncMessageNotificationsReadFromChat(userId: string): Promise<void> {
  await db.$executeRaw`
    UPDATE notifications n
    SET read = true
    FROM chat_room_members m
    WHERE n.user_id = ${userId}::uuid
      AND n.type = 'MESSAGE'::"NotificationType"
      AND n.read = false
      AND n.room_id IS NOT NULL
      AND n.room_id = m.room_id
      AND m.user_id = ${userId}::uuid
      AND m.last_read_at IS NOT NULL
      AND m.last_read_at >= n.created_at
  `
}

export async function listNotifications(
  userId: string,
  opts: { unreadOnly?: boolean; limit?: number; before?: string },
) {
  await syncMessageNotificationsReadFromChat(userId)

  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100)
  const before = opts.before?.trim()

  let where: Prisma.NotificationWhereInput = {
    userId,
    ...(opts.unreadOnly ? { read: false } : {}),
  }

  if (before) {
    const cursor = await db.notification.findFirst({
      where: { id: before, userId },
      select: { id: true, createdAt: true },
    })
    if (cursor) {
      where = {
        AND: [
          where,
          {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              {
                AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }],
              },
            ],
          },
        ],
      }
    }
  }

  // Avoid N+1: single findMany with actor include (notifications list is not Redis-cached).
  const rows = await db.notification.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: { actor: { select: actorSelect } },
  })

  const hasMore = rows.length > limit
  const slice = hasMore ? rows.slice(0, limit) : rows
  const nextCursor =
    hasMore && slice.length > 0 ? slice[slice.length - 1]!.id : null

  return {
    items: await withNotificationExtras(userId, slice.map(serializeNotification)),
    hasMore,
    nextCursor,
  }
}

/** Mark unread chat message notifications for a room (e.g. after opening / reading the chat). */
export async function markMessageNotificationsReadForRoom(
  userId: string,
  roomId: string,
): Promise<number> {
  const res = await db.notification.updateMany({
    where: {
      userId,
      roomId,
      type: 'MESSAGE',
      read: false,
    },
    data: { read: true },
  })
  return res.count
}

export async function markNotificationRead(userId: string, notificationId: string) {
  const res = await db.notification.updateMany({
    where: { id: notificationId, userId },
    data: { read: true },
  })
  return res.count > 0
}

export async function markAllNotificationsRead(userId: string) {
  const res = await db.notification.updateMany({
    where: { userId, read: false },
    data: { read: true },
  })
  return res.count
}

export async function clearAllNotifications(userId: string) {
  const res = await db.notification.deleteMany({ where: { userId } })
  return res.count
}

export async function countUnreadNotifications(userId: string) {
  return db.notification.count({ where: { userId, read: false } })
}
