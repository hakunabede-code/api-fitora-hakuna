import { CACHE_PREFIX, invalidatePattern } from '../helpers/cache.js'

/** After CUD that affects dashboard stats or other cached aggregates. */
export async function invalidateStatsCaches(): Promise<void> {
  await invalidatePattern(`${CACHE_PREFIX}stats:*`)
}

/** @deprecated Use `invalidateStatsCaches` — kept as alias for existing call sites. */
export const invalidateAllEntityReadCaches = invalidateStatsCaches
