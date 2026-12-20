import { redis } from '../config/redis.js'
import logger from '../config/logger.js'

/**
 * True for the first caller to claim `key` within `ttlSec`, false for everyone after. Guards things
 * that must not repeat, like a push. Without Redis nobody gets the claim: silence beats spam.
 */
export async function claimOnce(key: string, ttlSec: number): Promise<boolean> {
  try {
    return (await redis.set(`once:${key}`, '1', { ex: ttlSec, nx: true })) !== null
  } catch (err) {
    logger.warn({ err: (err as Error).message, key }, 'claimOnce failed')
    return false
  }
}
