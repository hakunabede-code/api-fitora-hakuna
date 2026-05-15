import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import type { CacheStatus } from './cache.js'

export function setCacheHeader(c: Context<AppEnv>, status: CacheStatus): void {
  c.header('X-Cache', status)
}
