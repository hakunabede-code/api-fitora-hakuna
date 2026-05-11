import { CACHE_PREFIX, invalidatePattern } from '../helpers/cache.js'

/** After CUD that affects dashboard stats, leaderboard, weekly aggregates, or other cached reads. */
export async function invalidateStatsCaches(): Promise<void> {
  await Promise.allSettled([
    invalidatePattern(`${CACHE_PREFIX}stats:*`),
    invalidatePattern(`${CACHE_PREFIX}leaderboard:*`),
    invalidatePattern(`${CACHE_PREFIX}weekly-stats:*`),
    invalidatePattern(`${CACHE_PREFIX}follow-suggestions:*`),
    invalidatePattern(`${CACHE_PREFIX}explore-people:*`),
  ])
}

/** @deprecated Use `invalidateStatsCaches` — kept as alias for existing call sites. */
export const invalidateAllEntityReadCaches = invalidateStatsCaches
