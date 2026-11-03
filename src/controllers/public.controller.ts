import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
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
