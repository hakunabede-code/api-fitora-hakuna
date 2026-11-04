import { randomBytes } from 'node:crypto'
import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import logger from '../config/logger.js'
import { supabaseAdmin } from '../config/supabase.js'
import { sendAccountInvite } from './auth/passwordReset.service.js'
import { invalidateFeedCachesForPostEngagement } from './cacheInvalidation.service.js'
import * as postsService from './posts.service.js'
import { invalidatePublicFeed } from './publicFeed.service.js'

function assertSuperAdmin(actor: { type: UserType }) {
  if (actor.type !== 'SUPER_ADMIN') {
    throw new AppError('Only super admins can do this', 403, 'FORBIDDEN_403')
  }
}

/* ----------------------------------------------------------------- posts -- */

/**
 * Super-admin edit: caption and/or visibility. Team members hide posts instead,
 * because rewriting someone's words leaves no trace of what they said. Goes
 * through the normal post update (feed caches, serialization); a post that stops
 * being public also leaves Explore.
 */
export async function editPost(
  actor: { userId: string; type: UserType },
  postId: string,
  body: { content?: string; visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE' },
) {
  assertSuperAdmin(actor)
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

/**
 * Takes a post out of every feed, or puts it back. Nothing is lost: the author
 * still sees it, and its reports stay attached. A team member can only act on
 * posts they are allowed to see (see `listPostsForAdmin`).
 */
export async function setPostHidden(actor: { userId: string; type: UserType }, postId: string, hidden: boolean) {
  const post = await db.post.findUnique({
    where: { id: postId },
    select: { visibility: true, hiddenAt: true, _count: { select: { reports: true } } },
  })
  const visibleToActor =
    post && (actor.type === 'SUPER_ADMIN' || post.visibility === 'PUBLIC' || post.hiddenAt != null || post._count.reports > 0)
  if (!visibleToActor) throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')

  const updated = await db.post.update({
    where: { id: postId },
    data: hidden ? { hiddenAt: new Date(), featuredAt: null } : { hiddenAt: null },
    select: { id: true, hiddenAt: true },
  })
  await Promise.all([invalidateFeedCachesForPostEngagement(postId), invalidatePublicFeed()])
  logger.info({ actor: actor.userId, postId, hidden }, 'admin changed post visibility')
  return updated
}

/** Permanent: comments, likes, saves and reports go with it (FK cascade). Super admin only. */
export async function removePost(actor: { userId: string; type: UserType }, postId: string) {
  assertSuperAdmin(actor)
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
 * Create an account and email the person a link to choose their own password.
 * **Super admin only.** Nobody ever knows the password but them, which is what
 * lets the activity log prove who did what. The password set here is random and
 * thrown away. If the email fails, "Reset password" on the Users page resends it.
 *
 * Auth user first, then the profile row; if the row fails the auth user is
 * deleted again so no half-made account is left behind.
 */
export async function createAccount(
  actor: { userId: string; type: UserType },
  body: { email: string; username: string; name?: string; type: NewAccountType },
) {
  assertSuperAdmin(actor)

  const username = body.username.trim().toLowerCase()
  const taken = await db.user.findUnique({ where: { username }, select: { userId: true } })
  if (taken) throw usernameTaken()

  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email: body.email,
    password: `${randomBytes(32).toString('base64url')}aA1!`,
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
    const inviteSent = await sendAccountInvite(body.email, row.userId, row.name).then(
      () => true,
      (err: unknown) => {
        logger.error({ err, created: row.userId }, 'account invite email failed')
        return false
      },
    )
    return { ...row, email: body.email, inviteSent }
  } catch (err) {
    await supabaseAdmin.auth.admin.deleteUser(data.user.id).catch(() => {})
    if ((err as { code?: string }).code === 'P2002') throw usernameTaken()
    throw err
  }
}
