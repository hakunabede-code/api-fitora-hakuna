import { CACHE_PREFIX, cacheDelPattern } from '../helpers/cache.js'
import { db } from '../repositories/base.repository.js'
import logger from '../config/logger.js'

export async function invalidateLeaderboardCaches(): Promise<void> {
  await cacheDelPattern(`${CACHE_PREFIX}leaderboard:*`)
}

export async function invalidateWeeklyStatsCaches(userId?: string): Promise<void> {
  if (userId) {
    await cacheDelPattern(`${CACHE_PREFIX}weekly-stats:${userId}:*`)
    return
  }
  await cacheDelPattern(`${CACHE_PREFIX}weekly-stats:*`)
}

export async function invalidateFeedCachesForUsers(userIds: string[]): Promise<void> {
  const unique = [...new Set(userIds.filter(Boolean))]
  if (unique.length === 0) return
  await Promise.allSettled(
    unique.map((uid) => cacheDelPattern(`${CACHE_PREFIX}feed:${uid}:*`)),
  )
}

/** Invalidate all users' public feed timeline caches (`feed:all`). */
export async function invalidatePublicFeedCaches(): Promise<void> {
  await cacheDelPattern(`${CACHE_PREFIX}feed:*:all:*`)
}

export async function invalidateFollowDiscoveryCaches(userId: string): Promise<void> {
  await Promise.allSettled([
    cacheDelPattern(`${CACHE_PREFIX}follow-suggestions:${userId}:*`),
    cacheDelPattern(`${CACHE_PREFIX}explore-people:${userId}:*`),
  ])
}

export async function invalidateFeedAfterPostWrite(
  authorUserId: string,
  visibility: 'PUBLIC' | 'FRIENDS' | 'PRIVATE',
): Promise<void> {
  try {
    const followerRows = await db.follow.findMany({
      where: { followingId: authorUserId },
      select: { followerId: true },
    })
    const userIds = [authorUserId, ...followerRows.map((r) => r.followerId)]
    await invalidateFeedCachesForUsers(userIds)
    if (visibility === 'PUBLIC') {
      await Promise.allSettled([
        invalidatePublicFeedCaches(),
        cacheDelPattern(`${CACHE_PREFIX}explore-route-posts:*`),
      ])
    }
  } catch (e) {
    logger.warn({ err: (e as Error).message, authorUserId }, 'Feed cache invalidation failed (fail-open)')
  }
}

export async function invalidateStatsCaches(): Promise<void> {
  await Promise.allSettled([
    cacheDelPattern(`${CACHE_PREFIX}stats:*`),
    invalidateLeaderboardCaches(),
    invalidateWeeklyStatsCaches(),
    cacheDelPattern(`${CACHE_PREFIX}follow-suggestions:*`),
    cacheDelPattern(`${CACHE_PREFIX}explore-people:*`),
    cacheDelPattern(`${CACHE_PREFIX}feed:*`),
  ])
}

/** Broad invalidation for post engagement, documents, etc. */
export async function invalidateAllEntityReadCaches(): Promise<void> {
  await invalidateStatsCaches()
}

/** Narrow invalidation for likes/comments/saves — feed only, not leaderboard. */
export async function invalidateFeedCachesForPostEngagement(postId: string): Promise<void> {
  try {
    const post = await db.post.findUnique({
      where: { id: postId },
      select: { userId: true, visibility: true },
    })
    if (!post) return
    await invalidateFeedAfterPostWrite(post.userId, post.visibility)
    await cacheDelPattern(`${CACHE_PREFIX}explore-route-posts:*`)
  } catch (e) {
    logger.warn({ err: (e as Error).message, postId }, 'Post engagement feed cache invalidation failed')
  }
}
