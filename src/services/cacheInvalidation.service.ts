import { CACHE_PREFIX, invalidatePattern } from '../helpers/cache.js'

/** After CUD that affects dashboard stats or other cached aggregates. */
export async function invalidateAllEntityReadCaches(): Promise<void> {
  await invalidatePattern(`${CACHE_PREFIX}stats:*`)
}
