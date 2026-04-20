import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { invalidateAllEntityReadCaches } from './cacheInvalidation.service.js'

function canManageAll(userType: UserType) {
  return userType === 'ADMIN' || userType === 'SUPER_ADMIN'
}

export async function listPosts(query: { page: number; limit: number }) {
  const skip = (query.page - 1) * query.limit
  const [items, total] = await Promise.all([
    db.post.findMany({
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      include: {
        user: { select: { userId: true, name: true, type: true } },
        activity: {
          select: {
            id: true,
            title: true,
            type: true,
            distance: true,
            duration: true,
            startedAt: true,
          },
        },
        _count: { select: { likes: true, comments: true } },
      },
    }),
    db.post.count(),
  ])
  return { items, total }
}

export async function createPost(
  userId: string,
  userType: UserType,
  data: { content: string; activityId?: string | null; imageUrl?: string | null },
) {
  if (userType !== 'ATHLETE' && userType !== 'ADMIN' && userType !== 'SUPER_ADMIN') {
    throw new AppError('You cannot create posts', 403, 'FORBIDDEN_403')
  }
  if (data.activityId) {
    const act = await db.activity.findUnique({ where: { id: data.activityId } })
    if (!act || act.userId !== userId) {
      throw new AppError('Activity not found', 404, 'ACTIVITY_NOT_FOUND_404')
    }
    const existing = await db.post.findUnique({ where: { activityId: data.activityId } })
    if (existing) {
      throw new AppError('This activity already has a post', 409, 'POST_EXISTS_409')
    }
  }

  const row = await db.post.create({
    data: {
      userId,
      content: data.content,
      activityId: data.activityId ?? undefined,
      imageUrl: data.imageUrl ?? undefined,
    },
    include: {
      user: { select: { userId: true, name: true, type: true } },
      activity: true,
      _count: { select: { likes: true, comments: true } },
    },
  })
  await invalidateAllEntityReadCaches()
  return row
}

export async function getPost(id: string) {
  const row = await db.post.findUnique({
    where: { id },
    include: {
      user: { select: { userId: true, name: true, type: true } },
      activity: true,
      comments: {
        orderBy: { createdAt: 'asc' },
        include: {
          user: { select: { userId: true, name: true, type: true } },
        },
      },
      likes: { select: { userId: true } },
      _count: { select: { likes: true, comments: true } },
    },
  })
  if (!row) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  return row
}

export async function deletePost(id: string, actorUserId: string, actorType: UserType) {
  const existing = await db.post.findUnique({ where: { id } })
  if (!existing) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  if (existing.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  await db.post.delete({ where: { id } })
  await invalidateAllEntityReadCaches()
}

export async function addComment(postId: string, userId: string, content: string) {
  const post = await db.post.findUnique({ where: { id: postId } })
  if (!post) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  const row = await db.comment.create({
    data: { postId, userId, content },
    include: {
      user: { select: { userId: true, name: true, type: true } },
    },
  })
  await invalidateAllEntityReadCaches()
  return row
}

export async function toggleLike(postId: string, userId: string) {
  const post = await db.post.findUnique({ where: { id: postId } })
  if (!post) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  const existing = await db.postLike.findFirst({
    where: { postId, userId },
  })
  if (existing) {
    await db.postLike.delete({ where: { id: existing.id } })
    await invalidateAllEntityReadCaches()
    return { liked: false }
  }
  await db.postLike.create({ data: { postId, userId } })
  await invalidateAllEntityReadCaches()
  return { liked: true }
}
