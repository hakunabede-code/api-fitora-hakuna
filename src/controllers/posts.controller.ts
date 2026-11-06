import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as postsService from '../services/posts.service.js'
import { setCacheHeader } from '../helpers/cacheHeader.js'

export const listPosts = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as {
    page: number
    limit: number
    feed: 'all' | 'following'
    cursor?: string
  }
  const { items, total, hasNext, nextCursor, cache } = await postsService.listPosts(q, user.userId)
  setCacheHeader(c, cache)
  if (q.cursor?.trim()) {
    return response(c, 200, 'Posts retrieved successfully', items, null, [], {
      limit: q.limit,
      hasNext,
      nextCursor: nextCursor ?? null,
    })
  }
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  const metaOut = { ...meta, nextCursor: nextCursor ?? null }
  return response(c, 200, 'Posts retrieved successfully', items, null, [], metaOut, links)
}

export const listExploreRoutePosts = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total, cache } = await postsService.listExploreRoutePosts(q, user.userId)
  setCacheHeader(c, cache)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Posts retrieved successfully', items, null, [], meta, links)
}

export const createPost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as {
    content: string
    activityId?: string | null
    imageUrl?: string | null
    imageUrl2?: string | null
    visibility?: 'public' | 'friends' | 'private'
    locationLabel?: string | null
  }
  const row = await postsService.createPost(user.userId, user.type, body)
  return response(c, 201, 'Post created successfully', row)
}

export const listSavedPosts = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await postsService.listSavedPosts(q, user.userId)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Reposted posts retrieved successfully', items, null, [], meta, links)
}

export const listLikedPosts = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await postsService.listLikedPosts(q, user.userId)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Liked posts retrieved successfully', items, null, [], meta, links)
}

export const getPost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const q = c.get('validatedQuery') as {
    commentsLimit?: number
    commentsBefore?: string
  }
  const row = await postsService.getPost(id, user.userId, {
    commentsLimit: q.commentsLimit,
    commentsBefore: q.commentsBefore,
  })
  return response(c, 200, 'Post retrieved successfully', row)
}

export const updatePost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const body = c.get('validatedBody') as {
    content?: string
    imageUrl?: string | null
    imageUrl2?: string | null
    visibility?: 'public' | 'friends' | 'private'
  }
  const row = await postsService.updatePost(id, user.userId, user.type, body)
  return response(c, 200, 'Post updated successfully', row)
}

export const deletePost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  await postsService.deletePost(id, user.userId, user.type)
  return c.body(null, 204)
}

export const postComment = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const { content } = c.get('validatedBody') as { content: string }
  const row = await postsService.addComment(id, user.userId, content)
  return response(c, 201, 'Comment added', row)
}

export const updateComment = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id, commentId } = c.get('validatedParams') as { id: string; commentId: string }
  const { content } = c.get('validatedBody') as { content: string }
  const row = await postsService.updateComment(id, commentId, user.userId, user.type, content)
  return response(c, 200, 'Comment updated', row)
}

export const deleteComment = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id, commentId } = c.get('validatedParams') as { id: string; commentId: string }
  await postsService.deleteComment(id, commentId, user.userId, user.type)
  return c.body(null, 204)
}

export const postLike = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const result = await postsService.toggleLike(id, user.userId)
  return response(c, 200, 'OK', result)
}

export const savePost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const result = await postsService.savePost(id, user.userId)
  return response(c, 200, result.status === 'already' ? 'Post already reposted.' : 'Post reposted.', result)
}

export const unsavePost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const result = await postsService.unsavePost(id, user.userId)
  return response(c, 200, result.removed ? 'Repost removed.' : 'Post was not reposted.', result)
}

export const reportPost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const body = c.get('validatedBody') as { category: string; details?: string | null }
  const result = await postsService.reportPost(id, user.userId, body)
  const message =
    result.status === 'duplicate' ? 'You already reported this post.' : 'Thanks — we received your report.'
  return response(c, 200, message, result)
}
