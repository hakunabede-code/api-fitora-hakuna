import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'

export function requestLogFields(c: Context<AppEnv> | undefined): Record<string, string> {
  if (!c) return {}
  const o: Record<string, string> = {}
  const requestId = c.get('requestId')
  if (requestId) o.requestId = requestId
  const user = c.get('user')
  if (user) {
    o.userId = user.userId
    o.userType = user.type
  }
  return o
}
