import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import logger from '../config/logger.js'
import { supabaseAdmin } from '../config/supabase.js'
import * as postsService from './posts.service.js'
import { invalidatePublicFeed } from './publicFeed.service.js'

/* ----------------------------------------------------------------- posts -- */

/**
 * Moderator edit: caption and/or visibility. Goes through the normal post
 * update (feed caches, serialization); a post that stops being public also
 * leaves Explore.
 */
export async function editPost(
  actor: { userId: string; type: UserType },
  postId: string,
  body: { content?: string; visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE' },
) {
  const updated = await postsService.updatePost(postId, actor.userId, actor.type, {
    content: body.content,
    visibility: body.visibility?.toLowerCase() as 'public' | 'friends' | 'private' | undefined,
  })
  if (body.visibility && body.visibility !== 'PUBLIC') {
    await db.post.update({ where: { id: postId }, data: { featuredAt: null } })
  }
  await invalidatePublicFeed()
  logger.info({ actor: actor.userId, postId, fields: Object.keys(body) }, 'admin edited post')
  return { id: updated.id, content: updated.content, visibility: updated.visibility }
}

/** Permanent: comments, likes, saves and reports go with it (FK cascade). */
export async function removePost(actor: { userId: string; type: UserType }, postId: string) {
  await postsService.deletePost(postId, actor.userId, actor.type)
  await invalidatePublicFeed()
  logger.info({ actor: actor.userId, postId }, 'admin deleted post')
  return { id: postId }
}

/* -------------------------------------------------------------- accounts -- */

type NewAccountType = 'ATHLETE' | 'ADMIN'

const usernameTaken = () =>
  new AppError('Username is already taken', 409, 'USERNAME_TAKEN_409', [
    { field: 'username', message: 'Username is already taken' },
  ])

/**
 * Create a ready-to-use account (email already confirmed, so no email is sent).
 * Admin accounts can only be created by a super admin; any admin may create an
 * athlete. The person signs in with the password set here and can change it in
 * Account → Security.
 *
 * Auth user first, then the profile row; if the row fails the auth user is
 * deleted again so no half-made account is left behind.
 */
export async function createAccount(
  actor: { userId: string; type: UserType },
  body: { email: string; username: string; name?: string; password: string; type: NewAccountType },
) {
  if (body.type === 'ADMIN' && actor.type !== 'SUPER_ADMIN') {
    throw new AppError('Only super admins can create admin accounts', 403, 'FORBIDDEN_403')
  }

  const username = body.username.trim().toLowerCase()
  const taken = await db.user.findUnique({ where: { username }, select: { userId: true } })
  if (taken) throw usernameTaken()

  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email: body.email,
    password: body.password,
    email_confirm: true,
    user_metadata: { username, created_by_admin: actor.userId },
  })
  if (error || !data.user) {
    const msg = (error?.message ?? '').toLowerCase()
    if (msg.includes('already') && (msg.includes('registered') || msg.includes('exists'))) {
      throw new AppError('An account with this email already exists', 409, 'DUPLICATE_EMAIL_409', [
        { field: 'email', message: 'An account with this email already exists' },
      ])
    }
    if (msg.includes('password')) {
      throw new AppError(error?.message ?? 'Password rejected', 400, 'WEAK_PASSWORD_400', [
        { field: 'password', message: error?.message ?? 'Password rejected' },
      ])
    }
    logger.error({ err: error?.message }, 'admin createUser failed')
    throw new AppError('Could not create the account', 502, 'ACCOUNT_CREATE_FAILED_502')
  }

  try {
    const row = await db.user.create({
      data: {
        userId: data.user.id,
        username,
        name: body.name?.trim() || null,
        type: body.type,
        status: 'ACTIVE',
        passwordSignupAt: new Date(),
      },
      select: { userId: true, username: true, name: true, type: true, status: true, createdAt: true, updatedAt: true },
    })
    logger.info({ actor: actor.userId, created: row.userId, type: row.type }, 'admin created account')
    return { ...row, email: body.email }
  } catch (err) {
    await supabaseAdmin.auth.admin.deleteUser(data.user.id).catch(() => {})
    if ((err as { code?: string }).code === 'P2002') throw usernameTaken()
    throw err
  }
}
