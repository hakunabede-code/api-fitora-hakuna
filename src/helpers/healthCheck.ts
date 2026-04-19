import type { PrismaClient } from '@prisma/client'
import { db } from '../repositories/base.repository.js'

/** Rejects after `ms` for racing against I/O probes. */
function rejectAfter(ms: number): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error('timeout')), ms)
  })
}

type RedisPingable = {
  ping: () => Promise<unknown>
}

/**
 * Lightweight DB liveness (used by `/health`). Does not throw — returns `disconnected` on timeout or error.
 */
export async function checkDatabaseConnection(
  prisma: Pick<PrismaClient, '$queryRaw'> = db,
  timeoutMs = 3000,
): Promise<'connected' | 'disconnected'> {
  try {
    await Promise.race([prisma.$queryRaw`SELECT 1`, rejectAfter(timeoutMs)])
    return 'connected'
  } catch {
    return 'disconnected'
  }
}

/**
 * Redis REST ping (used by `/health`). Does not throw — returns `disconnected` on timeout or error.
 */
export async function checkRedisConnection(
  client: RedisPingable,
  timeoutMs = 2000,
): Promise<'connected' | 'disconnected'> {
  try {
    await Promise.race([client.ping(), rejectAfter(timeoutMs)])
    return 'connected'
  } catch {
    return 'disconnected'
  }
}
