import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { buildPagination } from '../helpers/pagination.js'
import { response } from '../helpers/response.js'
import * as adminService from '../services/admin.service.js'
import * as publicFeedService from '../services/publicFeed.service.js'
import * as adminContentService from '../services/adminContent.service.js'
import * as adminAccountsService from '../services/adminAccounts.service.js'
import * as adminAuditService from '../services/adminAudit.service.js'
import * as staffMfaService from '../services/auth/staffMfa.service.js'
import * as adminReportsService from '../services/adminReports.service.js'
import * as adminTrainersService from '../services/adminTrainers.service.js'
import { findAuthUserByEmail } from '../services/auth/authUserLookup.js'

const audit = (
  c: Context<AppEnv>,
  action: string,
  targetType: adminAuditService.AuditTargetType,
  targetId: string,
  summary: string,
) => adminAuditService.recordAdminAction(c.get('user')!, { action, targetType, targetId, summary })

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

  // Emails are for super admins only: they can search by one and see them in the list.
  const isSuperAdmin = c.get('user')!.type === 'SUPER_ADMIN'
  const emailMatch = isSuperAdmin && q.search?.includes('@') ? await findAuthUserByEmail(q.search) : null

  const { items, total, page, limit } = await adminService.listAdminUsers({ ...q, emailMatchUserId: emailMatch?.id })
  const { meta, links } = buildPagination(c, page, limit, total)
  const rows = isSuperAdmin ? await adminAccountsService.withAccountDetails(items) : items
  return response(c, 200, 'Users retrieved successfully', rows, null, [], meta, links)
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
  const changes = [body.type && `role to ${body.type}`, body.status && `status to ${body.status}`].filter(Boolean).join(' and ')
  await audit(c, 'USER_UPDATED', 'USER', targetUserId, `Changed @${updated.username} ${changes}`)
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
  await audit(c, 'USER_DELETED', 'USER', targetUserId, `Deleted @${deleted.username}`)
  return response(c, 200, 'User deleted successfully', deleted)
}

export const listAdminPosts = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as {
    page: number
    limit: number
    search?: string
    featured?: boolean
    hidden?: boolean
    visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE'
  }
  const { items, total, page, limit } = await publicFeedService.listPostsForAdmin({ ...q, actorType: c.get('user')!.type })
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Posts retrieved successfully', items, null, [], meta, links)
}

export const patchAdminPostFeatured = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const { featured } = c.get('validatedBody') as { featured: boolean }
  const updated = await publicFeedService.setPostFeatured(postId, featured)
  const author = await adminReportsService.postAuthorUsername(postId)
  await audit(c, featured ? 'POST_FEATURED' : 'POST_UNFEATURED', 'POST', postId, `${featured ? 'Featured' : 'Unfeatured'} a post by @${author}`)
  return response(c, 200, featured ? 'Post featured' : 'Post unfeatured', updated)
}

export const patchAdminPost = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const body = c.get('validatedBody') as { content?: string; visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE' }
  const updated = await adminContentService.editPost(c.get('user')!, postId, body)
  const author = await adminReportsService.postAuthorUsername(postId)
  await audit(c, 'POST_EDITED', 'POST', postId, `Edited a post by @${author} (${Object.keys(body).join(', ')})`)
  return response(c, 200, 'Post updated', updated)
}

export const patchAdminPostHidden = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const { hidden } = c.get('validatedBody') as { hidden: boolean }
  const updated = await adminContentService.setPostHidden(c.get('user')!, postId, hidden)
  const author = await adminReportsService.postAuthorUsername(postId)
  await audit(c, hidden ? 'POST_HIDDEN' : 'POST_UNHIDDEN', 'POST', postId, `${hidden ? 'Hid' : 'Unhid'} a post by @${author}`)
  return response(c, 200, hidden ? 'Post hidden' : 'Post visible again', updated)
}

export const deleteAdminPost = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const author = await adminReportsService.postAuthorUsername(postId)
  const removed = await adminContentService.removePost(c.get('user')!, postId)
  await audit(c, 'POST_DELETED', 'POST', postId, `Deleted a post by @${author}`)
  return response(c, 200, 'Post deleted', removed)
}

export const createAdminAccount = async (c: Context<AppEnv>): Promise<Response> => {
  const body = c.get('validatedBody') as {
    email: string
    username: string
    name?: string
    type: 'ATHLETE' | 'ADMIN'
  }
  const created = await adminContentService.createAccount(c.get('user')!, body)
  await audit(c, 'USER_CREATED', 'USER', created.userId, `Created ${created.type} account @${created.username}`)
  return response(c, 201, 'Account created', created)
}

/** Super-admin only; the route enforces it and the service re-checks. */
export const resetAdminUserMfa = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId } = c.get('validatedParams') as { userId: string }
  const result = await staffMfaService.resetMfa(c.get('user')!.type, userId)
  await audit(c, 'USER_MFA_RESET', 'USER', userId, `Reset 2FA for account ${userId}`)
  return response(c, 200, '2FA reset', result)
}

/** Team members may only reach members; the service enforces it. */
export const sendAdminPasswordReset = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId } = c.get('validatedParams') as { userId: string }
  const target = await adminAccountsService.sendPasswordReset(c.get('user')!.type, userId)
  await audit(c, 'USER_PASSWORD_RESET_SENT', 'USER', userId, `Sent a password reset email to @${target.username}`)
  return response(c, 200, 'Password reset email sent', target)
}

export const listAdminReports = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total, page, limit } = await adminReportsService.listReportedPosts(q)
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Reports retrieved successfully', items, null, [], meta, links)
}

export const dismissAdminReports = async (c: Context<AppEnv>): Promise<Response> => {
  const { postId } = c.get('validatedParams') as { postId: string }
  const result = await adminReportsService.dismissReports(postId)
  const author = await adminReportsService.postAuthorUsername(postId)
  await audit(c, 'REPORTS_DISMISSED', 'POST', postId, `Dismissed ${result.dismissed} report(s) on a post by @${author}`)
  return response(c, 200, 'Reports dismissed', result)
}

export const listAdminUserReports = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total, page, limit } = await adminReportsService.listReportedUsers(q)
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Profile reports retrieved successfully', items, null, [], meta, links)
}

export const dismissAdminUserReports = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId } = c.get('validatedParams') as { userId: string }
  const result = await adminReportsService.dismissUserReports(userId)
  await audit(c, 'USER_REPORTS_DISMISSED', 'USER', userId, `Dismissed ${result.dismissed} report(s) on @${result.username ?? 'unknown'}`)
  return response(c, 200, 'Reports dismissed', { userId: result.userId, dismissed: result.dismissed })
}

export const listAdminTrainers = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as Parameters<typeof adminTrainersService.listTrainers>[0]
  const { items, total, page, limit } = await adminTrainersService.listTrainers(q)
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Trainers retrieved successfully', items, null, [], meta, links)
}

export const patchAdminTrainerStatus = async (c: Context<AppEnv>): Promise<Response> => {
  const { userId } = c.get('validatedParams') as { userId: string }
  const { action, reason } = c.get('validatedBody') as { action: adminTrainersService.TrainerAction; reason?: string }
  const updated = await adminTrainersService.changeTrainerStatus(c.get('user')!.type, userId, action, reason)
  await audit(c, `TRAINER_${action}`, 'TRAINER', userId, `${action.charAt(0)}${action.slice(1).toLowerCase()} trainer @${updated.username}: now ${updated.status}`)
  return response(c, 200, 'Trainer updated', updated)
}

/** Super-admin only; the route enforces it. */
export const listAdminActivityLog = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as Parameters<typeof adminAuditService.listAdminActions>[0]
  const { items, total, page, limit } = await adminAuditService.listAdminActions(q)
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Activity log retrieved successfully', items, null, [], meta, links)
}
