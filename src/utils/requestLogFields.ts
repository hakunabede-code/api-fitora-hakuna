import type { Context } from 'hono'

export function requestLogFields(c: Context | undefined): Record<string, string> {
  if (!c) return {}
  const o: Record<string, string> = {}
  const requestId = (c.get as (key: string) => string | undefined)('requestId')
  if (requestId) o.requestId = requestId
  const user = (c.get as (key: string) => { userId: string; type: string } | undefined)('user')
  if (user) {
    o.userId = user.userId
    o.userType = user.type
  }
  return o
}
