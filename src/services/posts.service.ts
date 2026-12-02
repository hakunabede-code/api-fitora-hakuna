import { Prisma, type UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import {
  invalidateFeedAfterPostWrite,
  invalidateFeedCachesForPostEngagement,
} from './cacheInvalidation.service.js'
import {
  CACHE_PREFIX,
  cacheGet,
  cacheSet,
  stableHash,
  type CacheStatus,
} from '../helpers/cache.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'

function logFeedPerf(label: string, ms: number, extra?: Record<string, unknown>) {
  if (process.env.NODE_ENV === 'production') return
  logger.info({ msg: label, ms, ...extra })
}
import { encodePostCursor, decodePostCursor } from '../helpers/feedCursor.js'
import { profilePictureDocs } from './auth/userPayload.js'
import { loadViewerFollowsAuthors } from './follows.service.js'
import { batchResolvePostImages, normalizePostImages } from './postImageUrl.service.js'
import {
  feedListActivitySelect,
  serializeActivityForFeedWithViewer,
  toPostAuthorUser,
  type FeedListActivityRow,
} from './feedSerialization.js'
import { broadcastRealtime } from '../helpers/realtimeBroadcast.js'
import { REALTIME_EVENTS } from '../constants/realtime-events.js'
import { commentPreviewForNotification } from '../helpers/comment-content.js'
import { actorDisplayLabel, emitNotification } from './notifications.service.js'

const feedUserSelect = {
  userId: true,
  username: true,
  name: true,
  type: true,
  documents: profilePictureDocs,
} as const

async function safeBroadcast(
  channelName: string,
  event: string,
  payload: unknown,
): Promise<void> {
  await broadcastRealtime(channelName, event, payload)
}

async function broadcastPostEngagement(postId: string): Promise<void> {
  const post = await db.post.findUnique({
    where: { id: postId },
    select: {
      id: true,
      _count: { select: { likes: true, comments: true, saves: true } },
    },
  })
  if (!post) return
  await safeBroadcast(`post:${postId}`, REALTIME_EVENTS.POST_ENGAGEMENT_UPDATED, {
    postId,
    likes: post._count.likes,
    comments: post._count.comments,
    reposts: post._count.saves,
  })
}

const feedActivitySelectDetail = {
  id: true,
  userId: true,
  title: true,
  type: true,
  distance: true,
  duration: true,
  calories: true,
  avgPace: true,
  avgSpeed: true,
  elevGain: true,
  route: true,
  splits: true,
  isPublic: true,
  startedAt: true,
  endedAt: true,
  createdAt: true,
} as const satisfies Prisma.ActivitySelect

const POST_COMMENTS_PAGE_SIZE = 20

function canManageAll(userType: UserType) {
  return userType === 'ADMIN' || userType === 'SUPER_ADMIN'
}

function buildFollowingFeedWhere(viewerUserId: string): Prisma.PostWhereInput {
  return {
    OR: [
      { userId: viewerUserId },
      {
        user: {
          followers: {
            some: { followerId: viewerUserId },
          },
        },
      },
    ],
  }
}

async function canViewerAccessPostVisibility(
  post: { userId: string; visibility: 'PUBLIC' | 'FRIENDS' | 'PRIVATE'; hiddenAt: Date | null },
  viewerUserId: string,
): Promise<boolean> {
  if (post.userId === viewerUserId) return true
  if (post.hiddenAt) return false
  if (post.visibility === 'PUBLIC') return true
  if (post.visibility === 'PRIVATE') return false
  const [viewerFollowsAuthor, authorFollowsViewer] = await Promise.all([
    db.follow.findFirst({
      where: { followerId: viewerUserId, followingId: post.userId },
      select: { followerId: true },
    }),
    db.follow.findFirst({
      where: { followerId: post.userId, followingId: viewerUserId },
      select: { followerId: true },
    }),
  ])
  return !!viewerFollowsAuthor && !!authorFollowsViewer
}

async function assertViewerCanAccessPost(postId: string, viewerUserId: string) {
  const post = await db.post.findUnique({
    where: { id: postId },
    select: { id: true, userId: true, visibility: true, hiddenAt: true },
  })
  if (!post) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  const allowed = await canViewerAccessPostVisibility(post, viewerUserId)
  if (!allowed) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  return post
}

function buildPostVisibilityWhere(viewerUserId: string): Prisma.PostWhereInput {
  return {
    OR: [
      { userId: viewerUserId },
      { hiddenAt: null, visibility: 'PUBLIC' },
      {
        hiddenAt: null,
        visibility: 'FRIENDS',
        user: {
          followers: { some: { followerId: viewerUserId } },
          following: { some: { followingId: viewerUserId } },
        },
      },
    ],
  }
}

type FeedPostRow = {
  likes: { id: string }[]
  saves: { id: string }[]
  imageUrl: string | null
  imageUrl2: string | null
  userId: string
  user: Parameters<typeof toPostAuthorUser>[0]
  activity: FeedListActivityRow | null
} & Record<string, unknown>

type FeedListPayload = {
  items: Awaited<ReturnType<typeof mapFeedPostRows>>
  total: number
  hasNext: boolean
  nextCursor: string | null
}

function buildFeedCacheKey(
  viewerUserId: string,
  feed: 'all' | 'following',
  query: { page: number; limit: number; cursor?: string },
  limit: number,
): string {
  const trimmedCursor = query.cursor?.trim()
  if (trimmedCursor) {
    return `${CACHE_PREFIX}feed:${viewerUserId}:${feed}:cursor:${stableHash(trimmedCursor)}:limit:${limit}`
  }
  return `${CACHE_PREFIX}feed:${viewerUserId}:${feed}:page:${query.page}:limit:${limit}`
}

// Avoid N+1: batch-resolve signed image URLs for feed rows.
async function mapFeedPostRows(
  rows: FeedPostRow[],
  viewerUserId: string,
  followingSet: Set<string>,
) {
  const images = await batchResolvePostImages(rows)
  return rows.map(({ likes, saves, ...row }, idx) => ({
    ...row,
    user: toPostAuthorUser(row.user),
    activity: serializeActivityForFeedWithViewer(row.activity, viewerUserId),
    ...images[idx],
    likedByMe: likes.length > 0,
    repostedByMe: saves.length > 0,
    viewerFollowsAuthor:
      row.userId !== viewerUserId && followingSet.has(row.userId),
  }))
}

export async function listPosts(
  query: { page: number; limit: number; feed?: 'all' | 'following'; cursor?: string },
  viewerUserId: string,
): Promise<FeedListPayload & { cache: CacheStatus }> {
  const limit = Math.min(Math.max(query.limit, 1), 50)
  const feed = query.feed ?? 'all'
  const cacheKey = buildFeedCacheKey(viewerUserId, feed, query, limit)
  const hit = await cacheGet<FeedListPayload>(cacheKey)
  if (hit != null) {
    return { ...hit, cache: 'HIT' }
  }

  const t0 = Date.now()
  const result = await listPostsUncached(query, viewerUserId, limit, feed)
  logFeedPerf('posts.list.uncached', Date.now() - t0, { feed, limit })
  await cacheSet(cacheKey, result, env.CACHE_FEED_TTL_SEC)
  return { ...result, cache: 'MISS' }
}

const exploreRoutePostsCachePrefix = `${CACHE_PREFIX}explore-route-posts:`

export async function listExploreRoutePosts(
  query: { page: number; limit: number },
  viewerUserId: string,
): Promise<{
  items: Awaited<ReturnType<typeof mapFeedPostRows>>
  total: number
  cache: CacheStatus
}> {
  const limit = Math.min(Math.max(query.limit, 1), 50)
  const cacheKey = `${exploreRoutePostsCachePrefix}${viewerUserId}:${query.page}:${limit}`
  try {
    const hit = await cacheGet<{ items: Awaited<ReturnType<typeof mapFeedPostRows>>; total: number }>(
      cacheKey,
    )
    if (hit != null) {
      return { ...hit, cache: 'HIT' }
    }
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis explore-route-posts cache get failed (fail-open)')
  }

  const t0 = Date.now()
  const result = await listExploreRoutePostsUncached(viewerUserId, query.page, limit)
  logFeedPerf('posts.exploreRoutes.uncached', Date.now() - t0, { limit })
  try {
    await cacheSet(cacheKey, result, env.CACHE_EXPLORE_PEOPLE_TTL_SEC)
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis explore-route-posts cache set failed')
  }
  return { ...result, cache: 'MISS' }
}

async function listExploreRoutePostsUncached(viewerUserId: string, page: number, limit: number) {
  const skip = (page - 1) * limit

  const likeJoin = Prisma.sql`
    LEFT JOIN (
      SELECT l.post_id, COUNT(*)::int AS like_count
      FROM public.likes l
      GROUP BY l.post_id
    ) lc ON lc.post_id = p.id
  `

  const baseFrom = Prisma.sql`
    FROM public.posts p
    INNER JOIN public.activities a ON a.id = p.activity_id
    INNER JOIN public.users u ON u.user_id = p.user_id
    ${likeJoin}
    WHERE p.visibility = 'PUBLIC'::"PostVisibility"
      AND p.hidden_at IS NULL
      AND p.activity_id IS NOT NULL
      AND u.deleted_at IS NULL
      AND a.is_public = true
      AND a.distance_km >= 1
      -- Liked routes come first (ORDER BY below), but a new route is listed too:
      -- requiring a like kept it out of sight of anyone who could like it.
      AND a.route IS NOT NULL
      AND jsonb_typeof(a.route::jsonb) = 'object'
      -- The owner chose to hide the map: nothing to explore.
      AND COALESCE(a.route::jsonb->>'mapVisibility', 'full') <> 'hidden'
      -- Only routes with recorded points: the Explore card draws the line. A route id
      -- alone (a free run, an old preset) has nothing to draw, and counting it made
      -- pages come back short once the app dropped it.
      AND GREATEST(
        jsonb_array_length(CASE WHEN jsonb_typeof(a.route::jsonb->'path') = 'array' THEN a.route::jsonb->'path' ELSE '[]'::jsonb END),
        jsonb_array_length(CASE WHEN jsonb_typeof(a.route::jsonb->'trackedPath') = 'array' THEN a.route::jsonb->'trackedPath' ELSE '[]'::jsonb END),
        jsonb_array_length(CASE WHEN jsonb_typeof(a.route::jsonb->'routePath') = 'array' THEN a.route::jsonb->'routePath' ELSE '[]'::jsonb END)
      ) >= 2
  `

  const [idRows, countRows] = await Promise.all([
    db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT p.id
      ${baseFrom}
      ORDER BY COALESCE(lc.like_count, 0) DESC, p.created_at DESC, p.id DESC
      LIMIT ${limit}
      OFFSET ${skip}
    `),
    db.$queryRaw<{ count: bigint }[]>(Prisma.sql`
      SELECT COUNT(*)::bigint AS count
      ${baseFrom}
    `),
  ])

  const total = Number(countRows[0]?.count ?? 0)
  const ids = idRows.map((r) => r.id)
  if (ids.length === 0) {
    return { items: [], total }
  }

  const rows = await db.post.findMany({
    where: { id: { in: ids } },
    include: {
      user: { select: feedUserSelect },
      activity: {
        select: feedListActivitySelect,
      },
      likes: {
        where: { userId: viewerUserId },
        select: { id: true },
        take: 1,
      },
      saves: {
        where: { userId: viewerUserId },
        select: { id: true },
        take: 1,
      },
      _count: { select: { likes: true, comments: true, saves: true } },
    },
  })

  const order = new Map(ids.map((id, i) => [id, i]))
  const sorted = [...rows].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))

  const followingSet = await loadViewerFollowsAuthors(
    viewerUserId,
    sorted.map((r) => r.userId),
  )
  const items = await mapFeedPostRows(sorted as FeedPostRow[], viewerUserId, followingSet)

  return { items, total }
}

async function listPostsUncached(
  query: { page: number; limit: number; feed?: 'all' | 'following'; cursor?: string },
  viewerUserId: string,
  limit: number,
  feed: 'all' | 'following',
): Promise<FeedListPayload> {
  const visibilityWhere = buildPostVisibilityWhere(viewerUserId)
  const excludeOwnPrivateFromFeed: Prisma.PostWhereInput = {
    NOT: {
      userId: viewerUserId,
      visibility: 'PRIVATE',
    },
  }
  const baseWhere: Prisma.PostWhereInput =
    feed === 'following'
      ? {
          AND: [buildFollowingFeedWhere(viewerUserId), visibilityWhere, excludeOwnPrivateFromFeed],
        }
      : {
          AND: [{ visibility: 'PUBLIC', hiddenAt: null }, excludeOwnPrivateFromFeed],
        }

  const trimmedCursor = query.cursor?.trim()
  const cursorDecoded = trimmedCursor ? decodePostCursor(trimmedCursor) : null
  if (trimmedCursor && !cursorDecoded) {
    throw new AppError('Invalid cursor', 400, 'INVALID_CURSOR_400')
  }

  const useKeyset = !!cursorDecoded
  const cursorWhere: Prisma.PostWhereInput = cursorDecoded
    ? {
        OR: [
          { createdAt: { lt: cursorDecoded.createdAt } },
          {
            AND: [
              { createdAt: cursorDecoded.createdAt },
              { id: { lt: cursorDecoded.id } },
            ],
          },
        ],
      }
    : {}

  const where: Prisma.PostWhereInput =
    useKeyset && cursorWhere ? { AND: [baseWhere, cursorWhere] } : baseWhere

  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]

  if (useKeyset) {
    const rows = await db.post.findMany({
      where,
      orderBy,
      skip: 0,
      take: limit + 1,
      include: {
        user: { select: feedUserSelect },
        activity: {
          select: feedListActivitySelect,
        },
        likes: {
          where: { userId: viewerUserId },
          select: { id: true },
          take: 1,
        },
        saves: {
          where: { userId: viewerUserId },
          select: { id: true },
          take: 1,
        },
        _count: { select: { likes: true, comments: true, saves: true } },
      },
    })

    const hasNext = rows.length > limit
    const slice = rows.slice(0, limit) as FeedPostRow[]
    const followingSet = await loadViewerFollowsAuthors(
      viewerUserId,
      slice.map((r) => r.userId),
    )
    const items = await mapFeedPostRows(slice, viewerUserId, followingSet)

    const tail = slice[slice.length - 1]
    const nextCursor =
      hasNext && tail
        ? encodePostCursor({ createdAt: tail.createdAt as Date, id: tail.id as string })
        : null

    return { items, total: 0, hasNext, nextCursor }
  }

  const skip = (query.page - 1) * limit
  const [rows, total] = await Promise.all([
    db.post.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      include: {
        user: { select: feedUserSelect },
        activity: {
          select: feedListActivitySelect,
        },
        likes: {
          where: { userId: viewerUserId },
          select: { id: true },
          take: 1,
        },
        saves: {
          where: { userId: viewerUserId },
          select: { id: true },
          take: 1,
        },
        _count: { select: { likes: true, comments: true, saves: true } },
      },
    }),
    db.post.count({ where }),
  ])

  const followingSet = await loadViewerFollowsAuthors(
    viewerUserId,
    (rows as FeedPostRow[]).map((r) => r.userId),
  )
  const items = await mapFeedPostRows(rows as FeedPostRow[], viewerUserId, followingSet)

  const tail = rows[rows.length - 1]
  const hasAnotherPage = skip + rows.length < total
  const nextCursor =
    tail && hasAnotherPage
      ? encodePostCursor({ createdAt: tail.createdAt, id: tail.id })
      : null

  return { items, total, hasNext: hasAnotherPage, nextCursor }
}

export async function listSavedPosts(
  query: { page: number; limit: number },
  viewerUserId: string,
) {
  const skip = (query.page - 1) * query.limit
  const visibilityWhere = buildPostVisibilityWhere(viewerUserId)

  const [rows, total] = await Promise.all([
    db.postSave.findMany({
      where: {
        userId: viewerUserId,
        post: visibilityWhere,
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      include: {
        post: {
          include: {
            user: { select: feedUserSelect },
            activity: {
              select: feedListActivitySelect,
            },
            likes: {
              where: { userId: viewerUserId },
              select: { id: true },
              take: 1,
            },
            _count: { select: { likes: true, comments: true, saves: true } },
          },
        },
      },
    }),
    db.postSave.count({
      where: {
        userId: viewerUserId,
        post: visibilityWhere,
      },
    }),
  ])

  const posts = rows.map(({ post }) => post)
  const followingSet = await loadViewerFollowsAuthors(
    viewerUserId,
    posts.map((p) => p.userId),
  )
  const images = await batchResolvePostImages(posts)
  const items = posts.map((post, idx) => {
    const { likes, ...row } = post
    return {
      ...row,
      user: toPostAuthorUser(row.user),
      activity: serializeActivityForFeedWithViewer(row.activity, viewerUserId),
      ...images[idx],
      likedByMe: likes.length > 0,
      repostedByMe: true,
      viewerFollowsAuthor:
        row.userId !== viewerUserId && followingSet.has(row.userId),
    }
  })
  return { items, total }
}

export async function listLikedPosts(
  query: { page: number; limit: number },
  viewerUserId: string,
) {
  const skip = (query.page - 1) * query.limit
  const visibilityWhere = buildPostVisibilityWhere(viewerUserId)

  const [rows, total] = await Promise.all([
    db.postLike.findMany({
      where: {
        userId: viewerUserId,
        post: visibilityWhere,
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      include: {
        post: {
          include: {
            user: { select: feedUserSelect },
            activity: {
              select: feedListActivitySelect,
            },
            saves: {
              where: { userId: viewerUserId },
              select: { id: true },
              take: 1,
            },
            _count: { select: { likes: true, comments: true, saves: true } },
          },
        },
      },
    }),
    db.postLike.count({
      where: {
        userId: viewerUserId,
        post: visibilityWhere,
      },
    }),
  ])

  const posts = rows.map(({ post }) => post)
  const followingSet = await loadViewerFollowsAuthors(
    viewerUserId,
    posts.map((p) => p.userId),
  )
  const images = await batchResolvePostImages(posts)
  const items = posts.map((post, idx) => {
    const { saves, ...row } = post
    return {
      ...row,
      user: toPostAuthorUser(row.user),
      activity: serializeActivityForFeedWithViewer(row.activity, viewerUserId),
      ...images[idx],
      likedByMe: true,
      repostedByMe: saves.length > 0,
      viewerFollowsAuthor:
        row.userId !== viewerUserId && followingSet.has(row.userId),
    }
  })
  return { items, total }
}

export async function createPost(
  userId: string,
  userType: UserType,
  data: {
    content: string
    activityId?: string | null
    imageUrl?: string | null
    imageUrl2?: string | null
    visibility?: 'public' | 'friends' | 'private'
    locationLabel?: string | null
  },
) {
  if (userType !== 'ATHLETE' && userType !== 'TRAINER' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('You cannot create posts', 403, 'FORBIDDEN_403')
  }
  const normalizedVisibility =
    data.visibility === 'friends'
      ? 'FRIENDS'
      : data.visibility === 'private'
        ? 'PRIVATE'
        : 'PUBLIC'
  const postImages = normalizePostImages(data.imageUrl, data.imageUrl2)
  const locationLabel =
    typeof data.locationLabel === 'string' && data.locationLabel.trim()
      ? data.locationLabel.trim().slice(0, 280)
      : null
  let row
  try {
    row = await db.$transaction(async (tx) => {
      if (data.activityId) {
        const act = await tx.activity.findUnique({ where: { id: data.activityId } })
        if (!act || act.userId !== userId) {
          throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
        }
        const existing = await tx.post.findUnique({ where: { activityId: data.activityId } })
        if (existing) {
          throw new AppError('This activity already has a post', 409, 'POST_EXISTS_409')
        }
      }

      return tx.post.create({
        data: {
          userId,
          content: data.content,
          activityId: data.activityId ?? undefined,
          ...postImages,
          visibility: normalizedVisibility,
          locationLabel,
        },
        include: {
          user: { select: feedUserSelect },
          activity: {
            select: feedListActivitySelect,
          },
          _count: { select: { likes: true, comments: true } },
        },
      })
    })
  } catch (error) {
    if (
      data.activityId &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new AppError('This activity already has a post', 409, 'POST_EXISTS_409')
    }
    throw error
  }
  await invalidateFeedAfterPostWrite(userId, row.visibility)
  const [images] = await batchResolvePostImages([row])
  return {
    ...row,
    user: toPostAuthorUser(row.user),
    activity: serializeActivityForFeedWithViewer(row.activity, userId),
    ...images,
  }
}

export async function getPost(
  id: string,
  viewerUserId: string,
  opts?: { commentsLimit?: number; commentsBefore?: string },
) {
  const commentsLimit = Math.min(Math.max(opts?.commentsLimit ?? POST_COMMENTS_PAGE_SIZE, 1), 50)
  const commentsBefore = opts?.commentsBefore?.trim()

  const row = await db.post.findUnique({
    where: { id },
    include: {
      user: { select: feedUserSelect },
      activity: {
        select: feedActivitySelectDetail,
      },
      likes: {
        where: { userId: viewerUserId },
        select: { id: true },
        take: 1,
      },
      _count: { select: { likes: true, comments: true } },
    },
  })
  if (!row) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  const isOwner = row.userId === viewerUserId
  if (row.hiddenAt && !isOwner) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  const isPublic = row.visibility === 'PUBLIC'
  const isFriends = row.visibility === 'FRIENDS'
  if (!isOwner && !isPublic) {
    if (isFriends) {
      const [viewerFollowsAuthor, authorFollowsViewer] = await Promise.all([
        db.follow.findFirst({
          where: { followerId: viewerUserId, followingId: row.userId },
          select: { followerId: true },
        }),
        db.follow.findFirst({
          where: { followerId: row.userId, followingId: viewerUserId },
          select: { followerId: true },
        }),
      ])
      if (!viewerFollowsAuthor || !authorFollowsViewer) {
        throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
      }
    } else {
      throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
    }
  }

  let commentWhere: Prisma.CommentWhereInput = { postId: id }
  if (commentsBefore) {
    const cursor = await db.comment.findFirst({
      where: { id: commentsBefore, postId: id },
      select: { id: true, createdAt: true },
    })
    if (cursor) {
      commentWhere = {
        postId: id,
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          {
            AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }],
          },
        ],
      }
    }
  }

  const commentRows = await db.comment.findMany({
    where: commentWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: commentsLimit + 1,
    include: { user: { select: feedUserSelect } },
  })
  const hasMoreComments = commentRows.length > commentsLimit
  const commentSlice = hasMoreComments ? commentRows.slice(0, commentsLimit) : commentRows
  const commentsNextCursor =
    hasMoreComments && commentSlice.length > 0
      ? commentSlice[commentSlice.length - 1]!.id
      : null

  const { likes, ...rest } = row
  const [images] = await batchResolvePostImages([rest])
  return {
    ...rest,
    user: toPostAuthorUser(rest.user),
    ...images,
    likedByMe: likes.length > 0,
    comments: [...commentSlice]
      .reverse()
      .map((c) => ({ ...c, user: toPostAuthorUser(c.user) })),
    commentsHasMore: hasMoreComments,
    commentsNextCursor,
  }
}

export async function updatePost(
  id: string,
  actorUserId: string,
  actorType: UserType,
  data: {
    content?: string
    imageUrl?: string | null
    imageUrl2?: string | null
    visibility?: 'public' | 'friends' | 'private'
  },
) {
  const existing = await db.post.findUnique({ where: { id } })
  if (!existing) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  if (existing.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }

  const row = await db.post.update({
    where: { id },
    data: {
      ...(typeof data.content === 'string' ? { content: data.content } : {}),
      ...(data.imageUrl !== undefined || data.imageUrl2 !== undefined
        ? normalizePostImages(
            data.imageUrl !== undefined ? data.imageUrl : existing.imageUrl,
            data.imageUrl2 !== undefined ? data.imageUrl2 : existing.imageUrl2,
          )
        : {}),
      ...(data.visibility !== undefined
        ? {
            visibility:
              data.visibility === 'friends'
                ? 'FRIENDS'
                : data.visibility === 'private'
                  ? 'PRIVATE'
                  : 'PUBLIC',
          }
        : {}),
    },
    include: {
      user: { select: feedUserSelect },
      activity: {
        select: feedListActivitySelect,
      },
      likes: {
        where: { userId: actorUserId },
        select: { id: true },
        take: 1,
      },
      saves: {
        where: { userId: actorUserId },
        select: { id: true },
        take: 1,
      },
      _count: { select: { likes: true, comments: true, saves: true } },
    },
  })
  await invalidateFeedAfterPostWrite(existing.userId, row.visibility)
  const { likes, saves, ...rest } = row
  const [images] = await batchResolvePostImages([row])
  return {
    ...rest,
    user: toPostAuthorUser(rest.user),
    activity: serializeActivityForFeedWithViewer(rest.activity, actorUserId),
    ...images,
    likedByMe: likes.length > 0,
    repostedByMe: saves.length > 0,
    viewerFollowsAuthor: false,
  }
}

export async function deletePost(id: string, actorUserId: string, actorType: UserType) {
  const existing = await db.post.findUnique({ where: { id } })
  if (!existing) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  if (existing.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  await db.post.delete({ where: { id } })
  await invalidateFeedAfterPostWrite(existing.userId, existing.visibility)
}

export async function addComment(postId: string, userId: string, content: string) {
  await assertViewerCanAccessPost(postId, userId)
  const row = await db.comment.create({
    data: { postId, userId, content },
    include: {
      user: { select: feedUserSelect },
    },
  })
  await invalidateFeedCachesForPostEngagement(postId)
  await safeBroadcast(`post:${postId}`, REALTIME_EVENTS.COMMENT_CREATED, {
    id: row.id,
    postId,
    userId: row.userId,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    user: toPostAuthorUser(row.user),
  })
  await broadcastPostEngagement(postId)

  const postOwner = await db.post.findUnique({
    where: { id: postId },
    select: { userId: true },
  })
  if (postOwner?.userId && postOwner.userId !== userId) {
    const actor = actorDisplayLabel(row.user)
    void emitNotification({
      recipientUserId: postOwner.userId,
      actorUserId: userId,
      type: 'COMMENT',
      title: `${actor} commented on your post`,
      body: commentPreviewForNotification(row.content),
      postId,
      commentId: row.id,
    })
  }
  return { ...row, user: toPostAuthorUser(row.user) }
}

export async function updateComment(
  postId: string,
  commentId: string,
  actorUserId: string,
  actorType: UserType,
  content: string,
) {
  const row = await db.comment.findUnique({
    where: { id: commentId },
    include: { user: { select: feedUserSelect } },
  })
  if (!row || row.postId !== postId) {
    throw new AppError('Comment not found', 404, 'COMMENT_NOT_FOUND_404')
  }
  if (row.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const updated = await db.comment.update({
    where: { id: commentId },
    data: { content },
    include: { user: { select: feedUserSelect } },
  })
  await invalidateFeedCachesForPostEngagement(postId)
  await safeBroadcast(`post:${postId}`, REALTIME_EVENTS.COMMENT_UPDATED, {
    id: updated.id,
    postId,
    userId: updated.userId,
    content: updated.content,
    createdAt: updated.createdAt.toISOString(),
    user: toPostAuthorUser(updated.user),
  })
  await broadcastPostEngagement(postId)
  return { ...updated, user: toPostAuthorUser(updated.user) }
}

export async function deleteComment(
  postId: string,
  commentId: string,
  actorUserId: string,
  actorType: UserType,
) {
  const row = await db.comment.findUnique({
    where: { id: commentId },
    include: { post: { select: { userId: true } } },
  })
  if (!row || row.postId !== postId) {
    throw new AppError('Comment not found', 404, 'COMMENT_NOT_FOUND_404')
  }
  const isCommentOwner = row.userId === actorUserId
  const isPostOwner = row.post.userId === actorUserId
  if (!isCommentOwner && !isPostOwner && !canManageAll(actorType)) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  await db.comment.delete({ where: { id: commentId } })
  await invalidateFeedCachesForPostEngagement(postId)
  await safeBroadcast(`post:${postId}`, REALTIME_EVENTS.COMMENT_DELETED, { id: commentId, postId })
  await broadcastPostEngagement(postId)
}

export async function reportPost(
  postId: string,
  reporterUserId: string,
  data: { category: string; details?: string | null },
) {
  await assertViewerCanAccessPost(postId, reporterUserId)

  return db.$transaction(async (tx) => {
    const post = await tx.post.findUnique({ where: { id: postId } })
    if (!post) {
      throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
    }
    if (post.userId === reporterUserId) {
      throw new AppError('You cannot report your own post', 400, 'INVALID_REPORT_400')
    }
    const existing = await tx.postReport.findFirst({
      where: { postId, reporterUserId },
    })
    if (existing) {
      return { status: 'duplicate' as const }
    }
    await tx.postReport.create({
      data: {
        postId,
        reporterUserId,
        category: data.category,
        details: data.details?.trim() || null,
      },
    })
    return { status: 'recorded' as const }
  })
}

export async function toggleLike(postId: string, userId: string) {
  await assertViewerCanAccessPost(postId, userId)
  const postOwner = await db.post.findUnique({
    where: { id: postId },
    select: { userId: true },
  })

  const deleted = await db.postLike.deleteMany({ where: { postId, userId } })
  if (deleted.count > 0) {
    await invalidateFeedCachesForPostEngagement(postId)
    await broadcastPostEngagement(postId)
    return { liked: false }
  }

  try {
    await db.postLike.create({ data: { postId, userId } })
  } catch (err: unknown) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      return { liked: true }
    }
    throw err
  }

  await invalidateFeedCachesForPostEngagement(postId)
  await broadcastPostEngagement(postId)
  if (postOwner?.userId && postOwner.userId !== userId) {
    const actorRow = await db.user.findUnique({
      where: { userId },
      select: { username: true, name: true },
    })
    const actor = actorDisplayLabel(actorRow ?? {})
    void emitNotification({
      recipientUserId: postOwner.userId,
      actorUserId: userId,
      type: 'LIKE',
      title: `${actor} liked your post`,
      body: '',
      postId,
    })
  }
  return { liked: true }
}

export async function savePost(postId: string, userId: string) {
  await assertViewerCanAccessPost(postId, userId)
  try {
    await db.postSave.create({ data: { postId, userId } })
  } catch (err: unknown) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      return { status: 'already' as const }
    }
    throw err
  }
  await invalidateFeedCachesForPostEngagement(postId)
  await broadcastPostEngagement(postId)
  return { status: 'reposted' as const }
}

export async function unsavePost(postId: string, userId: string) {
  await assertViewerCanAccessPost(postId, userId)
  const res = await db.postSave.deleteMany({ where: { postId, userId } })
  await invalidateFeedCachesForPostEngagement(postId)
  await broadcastPostEngagement(postId)
  return { removed: res.count > 0 }
}
