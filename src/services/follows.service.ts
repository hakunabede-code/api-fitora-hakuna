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
import { batchResolvePostImageUrls } from './postImageUrl.service.js'
import { feedListActivitySelect, serializeActivityForFeedList, toPostAuthorUser } from './feedSerialization.js'
import { actorDisplayLabel, emitNotification } from './notifications.service.js'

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
  _count: {
    select: {
      followers: true,
      following: true,
    },
  },
} as const

export async function listFollowingIds(followerId: string): Promise<string[]> {
  const rows = await db.follow.findMany({
    where: { followerId },
    select: { followingId: true },
  })
  return rows.map((r) => r.followingId)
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
  const [followingRows, followerRows] = await Promise.all([
    db.follow.findMany({
      where: { followerId: userId },
      select: { followingId: true },
    }),
    db.follow.findMany({
      where: { followingId: userId },
      select: { followerId: true },
    }),
  ])
  const following = new Set(followingRows.map((r) => r.followingId))
  const out: string[] = []
  const seen = new Set<string>()
  for (const r of followerRows) {
    const id = r.followerId
    if (following.has(id) && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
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
  return { items: rows.map((r) => r.follower), total }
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
  return { items: rows.map((r) => r.following), total }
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

/** Avoid N+1: one exclude list + one user findMany (not per-candidate queries). */
async function getSuggestionsUncached(viewerId: string, limit: number) {
  const existing = await db.follow.findMany({
    where: { followerId: viewerId },
    select: { followingId: true },
  })
  const exclude = new Set(existing.map((e) => e.followingId))
  exclude.add(viewerId)

  return db.user.findMany({
    where: {
      deletedAt: null,
      type: 'ATHLETE',
      userId: { notIn: [...exclude] },
    },
    take: limit,
    orderBy: { createdAt: 'desc' },
    select: publicUserSelect,
  })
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
  const existing = await db.follow.findMany({
    where: { followerId: viewerId },
    select: { followingId: true },
  })
  const exclude = new Set(existing.map((e) => e.followingId))
  exclude.add(viewerId)
  const excludeIds = [...exclude]

  const where = {
    deletedAt: null,
    type: 'ATHLETE' as const,
    userId: { notIn: excludeIds },
  }
  const skip = (query.page - 1) * query.limit
  const [items, total] = await Promise.all([
    db.user.findMany({
      where,
      skip,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      select: publicUserSelect,
    }),
    db.user.count({ where }),
  ])
  return { items, total }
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
  return user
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
    const imageUrls = await batchResolvePostImageUrls(rows.map((row) => row.imageUrl))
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
        activity: serializeActivityForFeedList(rest.activity),
        imageUrl: imageUrls[idx] ?? null,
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
  const imageUrls = await batchResolvePostImageUrls(rows.map((row) => row.imageUrl))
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
      activity: serializeActivityForFeedList(rest.activity),
      imageUrl: imageUrls[idx] ?? null,
      likedByMe,
      repostedByMe,
      viewerFollowsAuthor: false,
    }
  })
  return { items, total }
}
