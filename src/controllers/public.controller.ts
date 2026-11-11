import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as followsService from '../services/follows.service.js'
import * as leaderboardService from '../services/leaderboard.service.js'
import * as publicFeedService from '../services/publicFeed.service.js'

/** Same reel for every guest — let browsers reuse it for a minute. */
const PUBLIC_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300'

export const listPublicFeed = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as { cursor?: number; limit: number }
  const data = await publicFeedService.listPublicFeed(q)
  c.header('Cache-Control', PUBLIC_CACHE_CONTROL)
  return response(c, 200, 'Public feed retrieved successfully', data)
}

export const getPublicPost = async (c: Context<AppEnv>): Promise<Response> => {
  const { id } = c.get('validatedParams') as { id: string }
  const post = await publicFeedService.getPublicPost(id)
  c.header('Cache-Control', PUBLIC_CACHE_CONTROL)
  return response(c, 200, 'Post retrieved successfully', post)
}

export const getPublicLeaderboard = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as {
    period: leaderboardService.LeaderboardPeriod
    metric: leaderboardService.LeaderboardMetric
    limit: number
  }
  const data = await leaderboardService.getPublicLeaderboard(q.period, q.metric, q.limit)
  c.header('Cache-Control', PUBLIC_CACHE_CONTROL)
  return response(c, 200, 'Leaderboard retrieved successfully', data)
}

export const searchPublicPeople = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as { q: string; limit: number }
  const items = await followsService.searchPeople(q.q, q.limit)
  c.header('Cache-Control', PUBLIC_CACHE_CONTROL)
  return response(c, 200, 'People retrieved successfully', items)
}

export const listPublicSuggestions = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as { limit: number }
  const items = await followsService.listPublicSuggestions(q.limit)
  c.header('Cache-Control', PUBLIC_CACHE_CONTROL)
  return response(c, 200, 'Suggestions retrieved successfully', items)
}
