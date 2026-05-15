import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as leaderboardService from '../services/leaderboard.service.js'
import { setCacheHeader } from '../helpers/cacheHeader.js'

export const getLeaderboard = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as {
    period: leaderboardService.LeaderboardPeriod
    metric: leaderboardService.LeaderboardMetric
    limit: number
  }
  const { data, cache } = await leaderboardService.getLeaderboard(
    q.period,
    q.metric,
    q.limit,
    user.userId,
    user.type,
  )
  setCacheHeader(c, cache)
  return response(c, 200, 'Leaderboard retrieved successfully', data)
}
