import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as weeklyStatsService from '../services/weeklyStats.service.js'
import { setCacheHeader } from '../helpers/cacheHeader.js'

export const getWeeklyStats = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { weekStart?: string }
  const { data: row, cache } = await weeklyStatsService.getMyWeeklyStats(
    user.userId,
    user.type,
    q.weekStart,
  )
  setCacheHeader(c, cache)
  return response(c, 200, 'Weekly stats retrieved successfully', row)
}

export const getWeeklyStatsHistory = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { weeks?: number }
  const rows = await weeklyStatsService.getWeeklyStatsHistory(user.userId, user.type, q.weeks ?? 7)
  return response(c, 200, 'Weekly history retrieved successfully', rows)
}
