import { CACHE_PREFIX, invalidatePattern } from '../helpers/cache.js'

/** After any CUD that affects dashboard stats, course lists/counts, or student lists. */
export async function invalidateAllEntityReadCaches(): Promise<void> {
  await Promise.all([
    invalidatePattern(`${CACHE_PREFIX}stats:*`),
    invalidatePattern(`${CACHE_PREFIX}courses:*`),
    invalidatePattern(`${CACHE_PREFIX}students:list:*`),
  ])
}
