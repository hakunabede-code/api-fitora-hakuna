import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { buildPagination } from '../helpers/pagination.js'
import { response } from '../helpers/response.js'
import * as adminService from '../services/admin.service.js'
import * as publicFeedService from '../services/publicFeed.service.js'
import * as adminContentService from '../services/adminContent.service.js'

export const getAdminDashboard = async (c: Context<AppEnv>): Promise<Response> => {
  const stats = await adminService.getAdminDashboard()
  return response(c, 200, 'Admin dashboard retrieved successfully', stats)
}

export const listAdminUsers = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as {
    page: number
    limit: number
    search?: string
    type?: 'ATHLETE' | 'TRAINER' | 'ADMIN' | 'SUPER_ADMIN'
    status?: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'
  }

  const { items, total, page, limit } = await adminService.listAdminUsers(q)
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Users retrieved successfully', items, null, [], meta, links)
}

export const patchAdminUser = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId: targetUserId } = c.get('validatedParams') as { userId: string }
  const body = c.get('validatedBody') as {
    status?: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'
    type?: 'ATHLETE' | 'TRAINER' | 'ADMIN' | 'SUPER_ADMIN'
  }
  const actor = c.get('user')!

  const updated = await adminService.updateAdminUser(
    actor.userId,
    actor.type,
    targetUserId,
    body,
  )
  return response(c, 200, 'User updated successfully', updated)
}

/** Super-admin only; the route enforces it and the service re-checks. */
export const deleteAdminUser = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId: targetUserId } = c.get('validatedParams') as { userId: string }
  const actor = c.get('user')!

  const deleted = await adminService.softDeleteAdminUser(
    actor.userId,
    actor.type,
    targetUserId,
  )
  return response(c, 200, 'User deleted successfully', deleted)
}

export const listAdminPosts = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as {
    page: number
    limit: number
    search?: string
    featured?: boolean
    visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE'
  }
  const { items, total, page, limit } = await publicFeedService.listPostsForAdmin(q)
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Posts retrieved successfully', items, null, [], meta, links)
}

export const patchAdminPostFeatured = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const { featured } = c.get('validatedBody') as { featured: boolean }
  const updated = await publicFeedService.setPostFeatured(postId, featured)
  return response(c, 200, featured ? 'Post featured' : 'Post unfeatured', updated)
}

export const patchAdminPost = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const body = c.get('validatedBody') as { content?: string; visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE' }
  const updated = await adminContentService.editPost(c.get('user')!, postId, body)
  return response(c, 200, 'Post updated', updated)
}

export const deleteAdminPost = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const removed = await adminContentService.removePost(c.get('user')!, postId)
  return response(c, 200, 'Post deleted', removed)
}

export const createAdminAccount = async (c: Context<AppEnv>): Promise<Response> => {
  const body = c.get('validatedBody') as {
    email: string
    username: string
    name?: string
    password: string
    type: 'ATHLETE' | 'ADMIN'
  }
  const created = await adminContentService.createAccount(c.get('user')!, body)
  return response(c, 201, 'Account created', created)
}
