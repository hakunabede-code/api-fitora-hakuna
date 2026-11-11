import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as followsService from '../services/follows.service.js'
import * as profileShellService from '../services/profile-shell.service.js'
import * as messagesService from '../services/messages.service.js'
import * as userReportsService from '../services/userReports.service.js'
import { setCacheHeader } from '../helpers/cacheHeader.js'

export const followUser = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { targetUserId } = c.get('validatedParams') as { targetUserId: string }
  const result = await followsService.followUser(user.userId, targetUserId)
  if (result.status === 'created') {
    const mutual = await followsService.areMutualFriends(user.userId, targetUserId)
    if (mutual) {
      await messagesService.ensureFriendDirectRoom(user.userId, targetUserId).catch(() => undefined)
    }
  }
  const message =
    result.status === 'already' ? 'You are already following this user.' : 'Now following this user.'
  return response(c, 200, message, result)
}

export const reportUser = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { targetUserId } = c.get('validatedParams') as { targetUserId: string }
  const body = c.get('validatedBody') as { category: string; details?: string | null }
  const result = await userReportsService.reportUser(targetUserId, user.userId, body)
  const message =
    result.status === 'duplicate' ? 'You already reported this profile.' : 'Thanks — we received your report.'
  return response(c, 200, message, result)
}

export const unfollowUser = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { targetUserId } = c.get('validatedParams') as { targetUserId: string }
  const result = await followsService.unfollowUser(user.userId, targetUserId)
  return response(c, 200, result.removed ? 'Unfollowed.' : 'You were not following this user.', result)
}

export const getFollowCounts = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId } = c.get('validatedParams') as { userId: string }
  const data = await followsService.getFollowCounts(userId)
  return response(c, 200, 'OK', data)
}

export const listFollowers = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId } = c.get('validatedParams') as { userId: string }
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await followsService.listFollowers(userId, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Followers retrieved successfully', items, null, [], meta, links)
}

export const listFollowing = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId } = c.get('validatedParams') as { userId: string }
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await followsService.listFollowing(userId, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Following retrieved successfully', items, null, [], meta, links)
}

export const searchPeople = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { q: string; limit: number }
  const items = await followsService.searchPeople(q.q, q.limit, user.userId)
  return response(c, 200, 'People retrieved successfully', items)
}

export const getSuggestions = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { limit: number }
  const { data: items, cache } = await followsService.getSuggestions(user.userId, q.limit)
  setCacheHeader(c, cache)
  return response(c, 200, 'Suggestions retrieved successfully', items)
}

export const listExplorePeople = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await followsService.listExplorePeople(user.userId, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'People retrieved successfully', items, null, [], meta, links)
}

export const getPublicProfile = async (c: Context<AppEnv>): Promise<Response> => {
  const { username } = c.get('validatedParams') as { username: string }
  const item = await followsService.getPublicProfileByUsername(username)
  return response(c, 200, 'Public profile retrieved successfully', item)
}

export const getPublicProfileShell = async (c: Context<AppEnv>): Promise<Response> => {
  const { username } = c.get('validatedParams') as { username: string }
  const viewer = c.get('viewer')
  const viewerUserId = viewer?.isEmailVerified ? viewer.userId : undefined
  const data = await profileShellService.getPublicProfileShell(username, viewerUserId)
  return response(c, 200, 'Public profile shell retrieved successfully', data)
}

export const listPublicTrainerReviews = async (c: Context<AppEnv>): Promise<Response> => {
  const { username } = c.get('validatedParams') as { username: string }
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await followsService.listPublicTrainerReviews(username, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Trainer reviews retrieved successfully', items, null, [], meta, links)
}

export const listPublicPosts = async (c: Context<AppEnv>): Promise<Response> => {
  const { username } = c.get('validatedParams') as { username: string }
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await followsService.listPublicPostsByUsername(username, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Public posts retrieved successfully', items, null, [], meta, links)
}

export const listPublicPostsForViewer = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { username } = c.get('validatedParams') as { username: string }
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await followsService.listPublicPostsByUsername(username, q, user.userId)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Public posts retrieved successfully', items, null, [], meta, links)
}

export const getFollowingStatus = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { userId } = c.get('validatedParams') as { userId: string }
  const following = await followsService.isFollowing(user.userId, userId)
  return response(c, 200, 'OK', { following })
}

export const getMutualFriendStatus = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { userId } = c.get('validatedParams') as { userId: string }
  const mutualFriend = await followsService.areMutualFriends(user.userId, userId)
  return response(c, 200, 'OK', { mutualFriend })
}
