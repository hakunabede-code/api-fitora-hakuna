import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, cacheGet, cacheSet, type CachedResult } from '../helpers/cache.js'
import logger from '../config/logger.js'
import {
  invalidateFeedCachesForUsers,
  invalidateFollowDiscoveryCaches,
} from './cacheInvalidation.service.js'
import { profilePictureDocs } from './auth/userPayload.js'
import { summarizeRatings } from '../helpers/ratingSummary.js'
import { batchResolvePostImages } from './postImageUrl.service.js'
import {
  feedListActivitySelect,
  serializeActivityForFeedWithViewer,
  toPostAuthorUser,
} from './feedSerialization.js'
import { actorDisplayLabel, emitNotification } from './notifications.service.js'

const publicTrainerProfileSelect = {
  id: true,
  tagline: true,
  bio: true,
  yearsExp: true,
  area: true,
  specializations: true,
  gymName: true,
  offersOnline: true,
  offersInPerson: true,
  totalClients: true,
  responseRate: true,
  reviews: {
    select: { rating: true },
  },
} as const

const publicUserSelect = {
  userId: true,
  username: true,
  name: true,
  type: true,
  documents: profilePictureDocs,
  profile: {
    select: {
      bio: true,
      state: true,
    },
  },
  trainerProfile: {
    where: { status: 'APPROVED' },
    select: publicTrainerProfileSelect,
  },
  _count: {
    select: {
      followers: true,
      following: true,
    },
  },
} as const

type PublicTrainerProfileRow = {
  id: string
  tagline: string | null
  bio: string | null
  yearsExp: number | null
  area: string | null
  specializations: string[]
  gymName: string | null
  offersOnline: boolean
  offersInPerson: boolean
  totalClients: number
  responseRate: number
  reviews: { rating: number }[]
}

export function formatPublicTrainerProfile(
  trainerProfile: PublicTrainerProfileRow | null | undefined,
) {
  if (!trainerProfile) return null
  const { avgRating, reviewCount, ratingCounts } = summarizeRatings(
    (trainerProfile.reviews ?? []).map((review) => review.rating),
  )
  const { reviews: _reviews, ...rest } = trainerProfile
  void _reviews
  return {
    ...rest,
    avgRating,
    reviewCount,
    ratingCounts,
  }
}

export function withPublicTrainerProfile<T extends { trainerProfile?: PublicTrainerProfileRow | null }>(
  user: T,
) {
  const { trainerProfile, ...rest } = user
  return {
    ...rest,
    trainerProfile: formatPublicTrainerProfile(trainerProfile),
  }
}

/** Batch: which of `authorIds` does `viewerId` follow? (feed page-scoped, avoids loading all follows.) */
export async function loadViewerFollowsAuthors(
  viewerId: string,
  authorIds: string[],
): Promise<Set<string>> {
  const unique = [...new Set(authorIds.filter((id) => id && id !== viewerId))]
  if (unique.length === 0) return new Set()
  const rows = await db.follow.findMany({
    where: { followerId: viewerId, followingId: { in: unique } },
    select: { followingId: true },
  })
  return new Set(rows.map((r) => r.followingId))
}

export async function followUser(followerId: string, targetUserId: string) {
  if (followerId === targetUserId) {
    throw new AppError('You cannot follow yourself', 400, 'INVALID_FOLLOW_400')
  }
  const target = await db.user.findFirst({
    where: { userId: targetUserId, deletedAt: null },
    select: { userId: true },
  })
  if (!target) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }
  try {
    await db.follow.create({
      data: { followerId, followingId: targetUserId },
    })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return { status: 'already' as const }
    }
    throw e
  }
  await Promise.allSettled([
    invalidateFollowDiscoveryCaches(followerId),
    invalidateFollowDiscoveryCaches(targetUserId),
    invalidateFeedCachesForUsers([followerId, targetUserId]),
  ])
  const actorRow = await db.user.findUnique({
    where: { userId: followerId },
    select: { username: true, name: true },
  })
  const actor = actorDisplayLabel(actorRow ?? {})
  void emitNotification({
    recipientUserId: targetUserId,
    actorUserId: followerId,
    type: 'FOLLOW',
    title: `${actor} started following you`,
    body: 'Say hi and swap routines.',
  })
  return { status: 'created' as const }
}

export async function unfollowUser(followerId: string, targetUserId: string) {
  const res = await db.follow.deleteMany({
    where: { followerId, followingId: targetUserId },
  })
  await Promise.allSettled([
    invalidateFollowDiscoveryCaches(followerId),
    invalidateFollowDiscoveryCaches(targetUserId),
    invalidateFeedCachesForUsers([followerId, targetUserId]),
  ])
  return { removed: res.count > 0 }
}

export async function getFollowCounts(userId: string) {
  const [following, followers] = await Promise.all([
    db.follow.count({ where: { followerId: userId } }),
    db.follow.count({ where: { followingId: userId } }),
  ])
  return { following, followers }
}

export async function isFollowing(followerId: string, targetUserId: string) {
  const row = await db.follow.findFirst({
    where: { followerId, followingId: targetUserId },
    select: { followerId: true },
  })
  return !!row
}

export async function areMutualFriends(userIdA: string, userIdB: string) {
  if (userIdA === userIdB) return false
  const [aFollowsB, bFollowsA] = await Promise.all([
    isFollowing(userIdA, userIdB),
    isFollowing(userIdB, userIdA),
  ])
  return aFollowsB && bFollowsA
}

/** Peer user ids that mutually follow `userId` (friend list for chat auto-DM sync). */
export async function listMutualFriendPeerIds(userId: string): Promise<string[]> {
  type MutualRow = { peer_id: string }
  const rows = await db.$queryRaw<MutualRow[]>(Prisma.sql`
    SELECT f1.following_id AS peer_id
    FROM public.follows f1
    INNER JOIN public.follows f2
      ON f2.follower_id = f1.following_id
      AND f2.following_id = f1.follower_id
    WHERE f1.follower_id = ${userId}::uuid
    LIMIT 500
  `)
  return rows.map((r) => r.peer_id)
}

export async function listFollowers(
  targetUserId: string,
  query: { page: number; limit: number },
) {
  const skip = (query.page - 1) * query.limit
  const [rows, total] = await Promise.all([
    db.follow.findMany({
      where: { followingId: targetUserId },
      skip,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      include: { follower: { select: publicUserSelect } },
    }),
    db.follow.count({ where: { followingId: targetUserId } }),
  ])
  return { items: rows.map((r) => withPublicTrainerProfile(r.follower)), total }
}

export async function listFollowing(
  targetUserId: string,
  query: { page: number; limit: number },
) {
  const skip = (query.page - 1) * query.limit
  const [rows, total] = await Promise.all([
    db.follow.findMany({
      where: { followerId: targetUserId },
      skip,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      include: { following: { select: publicUserSelect } },
    }),
    db.follow.count({ where: { followerId: targetUserId } }),
  ])
  return { items: rows.map((r) => withPublicTrainerProfile(r.following)), total }
}

export async function getSuggestions(
  viewerId: string,
  limit: number,
): Promise<CachedResult<Awaited<ReturnType<typeof getSuggestionsUncached>>>> {
  const cacheKey = `${CACHE_PREFIX}follow-suggestions:${viewerId}:${limit}`
  const hit = await cacheGet<Awaited<ReturnType<typeof getSuggestionsUncached>>>(cacheKey)
  if (hit != null) {
    return { data: hit, cache: 'HIT' }
  }

  const users = await getSuggestionsUncached(viewerId, limit)
  await cacheSet(cacheKey, users, env.CACHE_FOLLOW_SUGGESTIONS_TTL_SEC)
  return { data: users, cache: 'MISS' }
}

/** Athletes the viewer does not follow (NOT EXISTS — avoids huge `notIn` arrays). */
async function getSuggestionsUncached(viewerId: string, limit: number) {
  const viewerProfile = await db.profile.findUnique({
    where: { userId: viewerId },
    select: { state: true },
  })
  const viewerState = viewerProfile?.state ?? null

  type SuggestionRow = { user_id: string }
  const rows = viewerState
    ? await db.$queryRaw<SuggestionRow[]>(Prisma.sql`
        SELECT u.user_id
        FROM public.users u
        LEFT JOIN public.profiles p ON p.user_id = u.user_id
        WHERE u.deleted_at IS NULL
          AND u.type = 'ATHLETE'
          AND u.user_id <> ${viewerId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM public.follows f
            WHERE f.follower_id = ${viewerId}::uuid
              AND f.following_id = u.user_id
          )
        ORDER BY
          (p.state IS NOT NULL) DESC,
          (p.state = ${viewerState}::"State") DESC,
          u.created_at DESC
        LIMIT ${limit}
      `)
    : await db.$queryRaw<SuggestionRow[]>(Prisma.sql`
        SELECT u.user_id
        FROM public.users u
        LEFT JOIN public.profiles p ON p.user_id = u.user_id
        WHERE u.deleted_at IS NULL
          AND u.type = 'ATHLETE'
          AND u.user_id <> ${viewerId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM public.follows f
            WHERE f.follower_id = ${viewerId}::uuid
              AND f.following_id = u.user_id
          )
        ORDER BY (p.state IS NOT NULL) DESC, u.created_at DESC
        LIMIT ${limit}
      `)
  const userIds = rows.map((r) => r.user_id)
  if (userIds.length === 0) return []
  const users = await db.user.findMany({
    where: { userId: { in: userIds } },
    select: publicUserSelect,
  })
  const byId = new Map(users.map((u) => [u.userId, u]))
  return userIds.map((id) => byId.get(id)).filter((u): u is NonNullable<typeof u> => u != null)
}

/**
 * People to follow for someone without an account: active accounts with something
 * public to look at, most-followed first. The same list for every guest, so it is
 * cached as one.
 */
export async function listPublicSuggestions(limit: number) {
  const cacheKey = `${CACHE_PREFIX}public-suggestions:${limit}`
  type Suggested = ReturnType<typeof withPublicTrainerProfile<Prisma.UserGetPayload<{ select: typeof publicUserSelect }>>>
  const hit = await cacheGet<Suggested[]>(cacheKey)
  if (hit != null) return hit

  const rows = await db.user.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      type: { in: ['ATHLETE', 'TRAINER'] },
      posts: { some: { visibility: 'PUBLIC', hiddenAt: null } },
    },
    orderBy: [{ followers: { _count: 'desc' } }, { createdAt: 'desc' }],
    take: limit,
    select: publicUserSelect,
  })
  const users = rows.map(withPublicTrainerProfile)
  await cacheSet(cacheKey, users, env.CACHE_FOLLOW_SUGGESTIONS_TTL_SEC)
  return users
}

/**
 * Explore search: active athletes and trainers whose username or name contains
 * `q`. Usernames that start with it come first, then the most followed. The
 * viewer is left out of their own results; a guest search passes no viewer.
 */
export async function searchPeople(q: string, limit: number, viewerId?: string) {
  const term = q.trim()
  const rows = await db.user.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      type: { in: ['ATHLETE', 'TRAINER'] },
      ...(viewerId ? { userId: { not: viewerId } } : {}),
      OR: [
        { username: { contains: term, mode: 'insensitive' } },
        { name: { contains: term, mode: 'insensitive' } },
      ],
    },
    orderBy: [{ followers: { _count: 'desc' } }, { username: 'asc' }],
    // Read a few more than asked so usernames starting with the term can go first.
    take: Math.min(limit * 3, 60),
    select: publicUserSelect,
  })
  const lower = term.toLowerCase()
  const startsWithTerm = (u: (typeof rows)[number]) => (u.username ?? '').toLowerCase().startsWith(lower)
  return [...rows.filter(startsWithTerm), ...rows.filter((u) => !startsWithTerm(u))]
    .slice(0, limit)
    .map(withPublicTrainerProfile)
}

/** Paginated athletes the viewer does not follow — Explore People tab (not the suggestions shortcut). */
export async function listExplorePeople(
  viewerId: string,
  query: { page: number; limit: number },
) {
  const cacheKey = `${CACHE_PREFIX}explore-people:${viewerId}:${query.page}:${query.limit}`
  try {
    const hit = await cacheGet<Awaited<ReturnType<typeof listExplorePeopleUncached>>>(cacheKey)
    if (hit != null) return hit
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis explore-people cache get failed (fail-open)')
  }

  const data = await listExplorePeopleUncached(viewerId, query)
  try {
    await cacheSet(cacheKey, data, env.CACHE_EXPLORE_PEOPLE_TTL_SEC)
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'Redis explore-people cache set failed')
  }
  return data
}

async function listExplorePeopleUncached(viewerId: string, query: { page: number; limit: number }) {
  const skip = (query.page - 1) * query.limit
  const limit = query.limit

  type ExploreRow = {
    user_id: string
    username: string
    name: string | null
    type: string
    created_at: Date
  }

  const [itemsRaw, countRows] = await Promise.all([
    db.$queryRaw<ExploreRow[]>(Prisma.sql`
      SELECT u.user_id, u.username, u.name, u.type::text, u.created_at
      FROM public.users u
      WHERE u.deleted_at IS NULL
        AND u.type = 'ATHLETE'
        AND u.user_id <> ${viewerId}::uuid
        AND NOT EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = ${viewerId}::uuid
            AND f.following_id = u.user_id
        )
      ORDER BY u.created_at DESC
      LIMIT ${limit}
      OFFSET ${skip}
    `),
    db.$queryRaw<{ count: bigint }[]>(Prisma.sql`
      SELECT COUNT(*)::bigint AS count
      FROM public.users u
      WHERE u.deleted_at IS NULL
        AND u.type = 'ATHLETE'
        AND u.user_id <> ${viewerId}::uuid
        AND NOT EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = ${viewerId}::uuid
            AND f.following_id = u.user_id
        )
    `),
  ])

  const userIds = itemsRaw.map((r) => r.user_id)
  if (userIds.length === 0) {
    return { items: [], total: Number(countRows[0]?.count ?? 0) }
  }

  const items = await db.user.findMany({
    where: { userId: { in: userIds } },
    select: publicUserSelect,
  })
  const byId = new Map(items.map((u) => [u.userId, u]))
  const ordered = userIds
    .map((id) => byId.get(id))
    .filter((u): u is NonNullable<typeof u> => u != null)

  return {
    items: ordered.map((u) => withPublicTrainerProfile(u)),
    total: Number(countRows[0]?.count ?? 0),
  }
}

export async function getPublicProfileByUsername(username: string) {
  const normalized = username.trim().toLowerCase()
  const user = await db.user.findFirst({
    where: {
      deletedAt: null,
      username: { equals: normalized, mode: 'insensitive' },
    },
    select: publicUserSelect,
  })
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }
  return withPublicTrainerProfile(user)
}

export async function listPublicTrainerReviews(
  username: string,
  query: { page: number; limit: number },
) {
  const normalized = username.trim().toLowerCase()
  const trainer = await db.trainerProfile.findFirst({
    where: {
      status: 'APPROVED',
      user: {
        deletedAt: null,
        username: { equals: normalized, mode: 'insensitive' },
      },
    },
    select: { id: true },
  })
  if (!trainer) {
    throw new AppError('Trainer not found', 404, 'TRAINER_NOT_FOUND_404')
  }

  const where = { trainerId: trainer.id }
  const skip = (query.page - 1) * query.limit
  const [rows, total] = await Promise.all([
    db.trainerReview.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      select: {
        id: true,
        rating: true,
        comment: true,
        createdAt: true,
        reviewer: {
          select: {
            userId: true,
            username: true,
            name: true,
            documents: profilePictureDocs,
          },
        },
      },
    }),
    db.trainerReview.count({ where }),
  ])

  const items = rows.map((row) => ({
    id: row.id,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.createdAt.toISOString(),
    reviewer: {
      userId: row.reviewer.userId,
      username: row.reviewer.username,
      name: row.reviewer.name,
      profilePictureUrl: row.reviewer.documents[0]?.fileUrl?.trim() || null,
    },
  }))

  return { items, total }
}

export async function listPublicPostsByUsername(
  username: string,
  query: { page: number; limit: number; visibility?: 'private' },
  viewerUserId?: string,
) {
  const normalized = username.trim().toLowerCase()
  const user = await db.user.findFirst({
    where: {
      deletedAt: null,
      username: { equals: normalized, mode: 'insensitive' },
    },
    select: { userId: true },
  })
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }

  if (query.visibility === 'private') {
    if (!viewerUserId || viewerUserId !== user.userId) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
    }
    const skip = (query.page - 1) * query.limit
    const [rows, total] = await Promise.all([
      db.post.findMany({
        where: {
          userId: user.userId,
          visibility: 'PRIVATE',
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
        include: {
          user: { select: publicUserSelect },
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
      db.post.count({
        where: {
          userId: user.userId,
          visibility: 'PRIVATE',
        },
      }),
    ])
    const images = await batchResolvePostImages(rows)
    const items = rows.map((row, idx) => {
      const likedByMe = Array.isArray((row as { likes?: { id: string }[] }).likes)
        ? (((row as { likes?: { id: string }[] }).likes?.length ?? 0) > 0)
        : false
      const repostedByMe = Array.isArray((row as { saves?: { id: string }[] }).saves)
        ? (((row as { saves?: { id: string }[] }).saves?.length ?? 0) > 0)
        : false
      const { likes: _likes, saves: _saves, ...rest } = row as typeof row & {
        likes?: { id: string }[]
        saves?: { id: string }[]
      }
      void _likes
      void _saves
      return {
        ...rest,
        user: toPostAuthorUser(rest.user),
        activity: serializeActivityForFeedWithViewer(
          rest.activity,
          viewerUserId ?? '',
        ),
        ...images[idx],
        likedByMe,
        repostedByMe,
        viewerFollowsAuthor: false,
      }
    })
    return { items, total }
  }

  let canViewFriendsPosts = false
  if (viewerUserId && viewerUserId === user.userId) {
    canViewFriendsPosts = true
  } else if (viewerUserId) {
    const [viewerFollowsAuthor, authorFollowsViewer] = await Promise.all([
      db.follow.findFirst({
        where: { followerId: viewerUserId, followingId: user.userId },
        select: { followerId: true },
      }),
      db.follow.findFirst({
        where: { followerId: user.userId, followingId: viewerUserId },
        select: { followerId: true },
      }),
    ])
    canViewFriendsPosts = !!viewerFollowsAuthor && !!authorFollowsViewer
  }

  const allowedVisibilities: ('PUBLIC' | 'FRIENDS')[] = canViewFriendsPosts
    ? ['PUBLIC', 'FRIENDS']
    : ['PUBLIC']

  const skip = (query.page - 1) * query.limit
  const includeLikesAndSaves = !!viewerUserId
  const [rows, total] = await Promise.all([
    db.post.findMany({
      where: {
        visibility: { in: allowedVisibilities },
        // Hidden by staff: only its author still sees it.
        AND: [{ OR: [{ hiddenAt: null }, ...(viewerUserId ? [{ userId: viewerUserId }] : [])] }],
        OR: [
          { userId: user.userId },
          {
            saves: {
              some: { userId: user.userId },
            },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      include: {
        user: { select: publicUserSelect },
        activity: {
          select: feedListActivitySelect,
        },
        ...(includeLikesAndSaves
          ? {
              likes: {
                where: { userId: viewerUserId! },
                select: { id: true },
                take: 1,
              },
              saves: {
                where: { userId: viewerUserId! },
                select: { id: true },
                take: 1,
              },
            }
          : {}),
        _count: { select: { likes: true, comments: true, saves: true } },
      },
    }),
    db.post.count({
      where: {
        visibility: { in: allowedVisibilities },
        // Hidden by staff: only its author still sees it.
        AND: [{ OR: [{ hiddenAt: null }, ...(viewerUserId ? [{ userId: viewerUserId }] : [])] }],
        OR: [
          { userId: user.userId },
          {
            saves: {
              some: { userId: user.userId },
            },
          },
        ],
      },
    }),
  ])
  const images = await batchResolvePostImages(rows)
  const items = rows.map((row, idx) => {
    const likedByMe = includeLikesAndSaves && Array.isArray((row as { likes?: { id: string }[] }).likes)
      ? (((row as { likes?: { id: string }[] }).likes?.length ?? 0) > 0)
      : false
    const repostedByMe = includeLikesAndSaves && Array.isArray((row as { saves?: { id: string }[] }).saves)
      ? (((row as { saves?: { id: string }[] }).saves?.length ?? 0) > 0)
      : false
    const { likes: _likes, saves: _saves, ...rest } = row as typeof row & {
      likes?: { id: string }[]
      saves?: { id: string }[]
    }
    void _likes
    void _saves
    return {
      ...rest,
      user: toPostAuthorUser(rest.user),
      activity: serializeActivityForFeedWithViewer(
        rest.activity,
        viewerUserId ?? '',
      ),
      ...images[idx],
      likedByMe,
      repostedByMe,
      viewerFollowsAuthor: false,
    }
  })
  return { items, total }
}
