import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as postsService from '../services/posts.service.js'

export const listPosts = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await postsService.listPosts(q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Posts retrieved successfully', items, null, [], meta, links)
}

export const createPost = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as {
    content: string
    activityId?: string | null
    imageUrl?: string | null
  }
  const row = await postsService.createPost(user.userId, user.type, body)
  return response(c, 201, 'Post created successfully', row)
}

export const getPost = async (c: Context<AppEnv>): Promise<Response> => {
  const { id } = c.get('validatedParams') as { id: string }
  const row = await postsService.getPost(id)
  return response(c, 200, 'Post retrieved successfully', row)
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

export const postLike = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const result = await postsService.toggleLike(id, user.userId)
  return response(c, 200, 'OK', result)
}
