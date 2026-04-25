import type { Prisma, UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { invalidateAllEntityReadCaches } from './cacheInvalidation.service.js'
import { profilePictureDocs } from './auth/userPayload.js'
import { listFollowingIds } from './follows.service.js'

const feedUserSelect = {
  userId: true,
  username: true,
  name: true,
  type: true,
  documents: profilePictureDocs,
} as const

function canManageAll(userType: UserType) {
  return userType === 'ADMIN' || userType === 'SUPER_ADMIN'
}

function buildPostVisibilityWhere(viewerUserId: string): Prisma.PostWhereInput {
  return {
    OR: [
      { userId: viewerUserId },
      { visibility: 'PUBLIC' },
      {
        visibility: 'FRIENDS',
        user: {
          followers: { some: { followerId: viewerUserId } },
          following: { some: { followingId: viewerUserId } },
        },
      },
    ],
  }
}

export async function listPosts(
  query: { page: number; limit: number; feed?: 'all' | 'following' },
  viewerUserId: string,
) {
  const skip = (query.page - 1) * query.limit
  const feed = query.feed ?? 'all'
  const followingIds = await listFollowingIds(viewerUserId)
  const followingSet = new Set(followingIds)
  const visibilityWhere = buildPostVisibilityWhere(viewerUserId)
  const where =
    feed === 'following'
      ? {
          AND: [
            { userId: { in: [...new Set([viewerUserId, ...followingIds])] } },
            visibilityWhere,
          ],
        }
      : visibilityWhere

  const [rows, total] = await Promise.all([
    db.post.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      include: {
        user: { select: feedUserSelect },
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
        likes: {
          where: { userId: viewerUserId },
          select: { id: true },
          take: 1,
        },
        saves: {
          where: { userId: viewerUserId },
          select: { id: true },
          take: 1,
        },
        _count: { select: { likes: true, comments: true, saves: true } },
      },
    }),
    db.post.count({ where }),
  ])
  const items = rows.map(({ likes, saves, ...row }) => ({
    ...row,
    likedByMe: likes.length > 0,
    repostedByMe: saves.length > 0,
    viewerFollowsAuthor:
      row.userId !== viewerUserId && followingSet.has(row.userId),
  }))
  return { items, total }
}

export async function listSavedPosts(
  query: { page: number; limit: number },
  viewerUserId: string,
) {
  const skip = (query.page - 1) * query.limit
  const followingIds = await listFollowingIds(viewerUserId)
  const followingSet = new Set(followingIds)

  const [rows, total] = await Promise.all([
    db.postSave.findMany({
      where: { userId: viewerUserId },
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      include: {
        post: {
          include: {
            user: { select: feedUserSelect },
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
            likes: {
              where: { userId: viewerUserId },
              select: { id: true },
              take: 1,
            },
            _count: { select: { likes: true, comments: true, saves: true } },
          },
        },
      },
    }),
    db.postSave.count({ where: { userId: viewerUserId } }),
  ])

  const items = rows.map(({ post }) => {
    const { likes, ...row } = post
    return {
      ...row,
      likedByMe: likes.length > 0,
      repostedByMe: true,
      viewerFollowsAuthor:
        row.userId !== viewerUserId && followingSet.has(row.userId),
    }
  })
  return { items, total }
}

export async function listLikedPosts(
  query: { page: number; limit: number },
  viewerUserId: string,
) {
  const skip = (query.page - 1) * query.limit
  const followingIds = await listFollowingIds(viewerUserId)
  const followingSet = new Set(followingIds)

  const [rows, total] = await Promise.all([
    db.postLike.findMany({
      where: { userId: viewerUserId },
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      include: {
        post: {
          include: {
            user: { select: feedUserSelect },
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
            saves: {
              where: { userId: viewerUserId },
              select: { id: true },
              take: 1,
            },
            _count: { select: { likes: true, comments: true, saves: true } },
          },
        },
      },
    }),
    db.postLike.count({ where: { userId: viewerUserId } }),
  ])

  const items = rows.map(({ post }) => {
    const { saves, ...row } = post
    return {
      ...row,
      likedByMe: true,
      repostedByMe: saves.length > 0,
      viewerFollowsAuthor:
        row.userId !== viewerUserId && followingSet.has(row.userId),
    }
  })
  return { items, total }
}

export async function createPost(
  userId: string,
  userType: UserType,
  data: {
    content: string
    activityId?: string | null
    imageUrl?: string | null
    visibility?: 'public' | 'friends' | 'private'
  },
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
      visibility:
        data.visibility === 'friends'
          ? 'FRIENDS'
          : data.visibility === 'private'
            ? 'PRIVATE'
            : 'PUBLIC',
    },
    include: {
      user: { select: feedUserSelect },
      activity: true,
      _count: { select: { likes: true, comments: true } },
    },
  })
  await invalidateAllEntityReadCaches()
  return row
}

export async function getPost(id: string, viewerUserId: string) {
  const row = await db.post.findUnique({
    where: { id },
    include: {
      user: { select: feedUserSelect },
      activity: true,
      comments: {
        orderBy: { createdAt: 'desc' },
        take: 3,
        include: {
          user: { select: feedUserSelect },
        },
      },
      likes: { select: { userId: true } },
      _count: { select: { likes: true, comments: true } },
    },
  })
  if (!row) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  const isOwner = row.userId === viewerUserId
  const isPublic = row.visibility === 'PUBLIC'
  const isFriends = row.visibility === 'FRIENDS'
  if (!isOwner && !isPublic) {
    if (isFriends) {
      const [viewerFollowsAuthor, authorFollowsViewer] = await Promise.all([
        db.follow.findFirst({
          where: { followerId: viewerUserId, followingId: row.userId },
          select: { followerId: true },
        }),
        db.follow.findFirst({
          where: { followerId: row.userId, followingId: viewerUserId },
          select: { followerId: true },
        }),
      ])
      if (!viewerFollowsAuthor || !authorFollowsViewer) {
        throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
      }
    } else {
      throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
    }
  }
  return {
    ...row,
    comments: [...row.comments].reverse(),
  }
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
      user: { select: feedUserSelect },
    },
  })
  await invalidateAllEntityReadCaches()
  return row
}

export async function updateComment(
  postId: string,
  commentId: string,
  actorUserId: string,
  actorType: UserType,
  content: string,
) {
  const row = await db.comment.findUnique({
    where: { id: commentId },
    include: { user: { select: feedUserSelect } },
  })
  if (!row || row.postId !== postId) {
    throw new AppError('Comment not found', 404, 'COMMENT_NOT_FOUND_404')
  }
  if (row.userId !== actorUserId && !canManageAll(actorType)) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  const updated = await db.comment.update({
    where: { id: commentId },
    data: { content },
    include: { user: { select: feedUserSelect } },
  })
  await invalidateAllEntityReadCaches()
  return updated
}

export async function deleteComment(
  postId: string,
  commentId: string,
  actorUserId: string,
  actorType: UserType,
) {
  const row = await db.comment.findUnique({
    where: { id: commentId },
    include: { post: { select: { userId: true } } },
  })
  if (!row || row.postId !== postId) {
    throw new AppError('Comment not found', 404, 'COMMENT_NOT_FOUND_404')
  }
  const isCommentOwner = row.userId === actorUserId
  const isPostOwner = row.post.userId === actorUserId
  if (!isCommentOwner && !isPostOwner && !canManageAll(actorType)) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN_403')
  }
  await db.comment.delete({ where: { id: commentId } })
  await invalidateAllEntityReadCaches()
}

export async function reportPost(
  postId: string,
  reporterUserId: string,
  data: { category: string; details?: string | null },
) {
  const post = await db.post.findUnique({ where: { id: postId } })
  if (!post) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  if (post.userId === reporterUserId) {
    throw new AppError('You cannot report your own post', 400, 'INVALID_REPORT_400')
  }
  const existing = await db.postReport.findFirst({
    where: { postId, reporterUserId },
  })
  if (existing) {
    return { status: 'duplicate' as const }
  }
  await db.postReport.create({
    data: {
      postId,
      reporterUserId,
      category: data.category,
      details: data.details?.trim() || null,
    },
  })
  return { status: 'recorded' as const }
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

export async function savePost(postId: string, userId: string) {
  const post = await db.post.findUnique({ where: { id: postId }, select: { id: true } })
  if (!post) {
    throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  }
  const existing = await db.postSave.findFirst({
    where: { postId, userId },
    select: { id: true },
  })
  if (existing) {
    return { status: 'already' as const }
  }
  await db.postSave.create({ data: { postId, userId } })
  await invalidateAllEntityReadCaches()
  return { status: 'reposted' as const }
}

export async function unsavePost(postId: string, userId: string) {
  const res = await db.postSave.deleteMany({ where: { postId, userId } })
  await invalidateAllEntityReadCaches()
  return { removed: res.count > 0 }
}
