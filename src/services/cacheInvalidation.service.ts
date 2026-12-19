import { CACHE_PREFIX, cacheDelPattern } from '../helpers/cache.js'
import { db } from '../repositories/base.repository.js'
import logger from '../config/logger.js'

export async function invalidateLeaderboardCaches(): Promise<void> {
  await cacheDelPattern(`${CACHE_PREFIX}leaderboard:*`)
}

/** Challenge progress is summed from activities, so any activity change can move it. */
export async function invalidateChallengeCaches(): Promise<void> {
  await cacheDelPattern(`${CACHE_PREFIX}challenges:*`)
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

/**
 * Cap on per-follower cache invalidation fan-out. Popular accounts (creators
 * with 5k+ followers) previously produced O(followers) `SCAN`s per post write.
 * We now invalidate the author + a bounded slice of the most recently active
 * followers. The remaining followers still see up-to-date content via:
 *   - the public feed timeline flush (`invalidatePublicFeedCaches`) for PUBLIC
 *     visibility posts, and
 *   - natural TTL expiry on their `feed:<userId>:*` cache keys.
 * If sustained real-time freshness across huge audiences is needed, move this
 * to an async fan-out worker.
 */
const FOLLOWER_INVALIDATION_MAX = 200

export async function invalidateFeedAfterPostWrite(
  authorUserId: string,
  visibility: 'PUBLIC' | 'FRIENDS' | 'PRIVATE',
): Promise<void> {
  try {
    const followerRows = await db.follow.findMany({
      where: { followingId: authorUserId },
      select: { followerId: true },
      orderBy: { createdAt: 'desc' },
      take: FOLLOWER_INVALIDATION_MAX + 1,
    })

    const wasCapped = followerRows.length > FOLLOWER_INVALIDATION_MAX
    const bounded = wasCapped ? followerRows.slice(0, FOLLOWER_INVALIDATION_MAX) : followerRows

    if (wasCapped) {
      logger.info(
        { authorUserId, cap: FOLLOWER_INVALIDATION_MAX },
        'Feed cache fan-out capped; remaining followers rely on TTL / public feed flush',
      )
    }

    const userIds = [authorUserId, ...bounded.map((r) => r.followerId)]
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
    invalidateChallengeCaches(),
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
