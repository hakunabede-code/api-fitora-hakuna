import type { UserType } from '@prisma/client'
import type { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { CACHE_PREFIX, cacheDel, cacheGet, cacheSet } from '../helpers/cache.js'
import logger from '../config/logger.js'
import { profilePictureDocs } from './auth/userPayload.js'
import { batchResolvePostImageUrls } from './postImageUrl.service.js'
import {
  feedListActivitySelect,
  serializeActivityForFeedWithViewer,
  toPostAuthorUser,
} from './feedSerialization.js'

/**
 * Signed-out Explore feed: a short, curated reel that shows what Fitora looks
 * like before asking anyone to sign up.
 *
 * Order: admin-featured posts first (newest feature first), then recent public
 * posts that have a photo or a route, so the reel is never empty before anyone
 * has been featured. Capped at {@link PUBLIC_FEED_MAX}; the client ends the reel
 * with a sign-up card.
 *
 * Everything served here is what a non-owner may see: public posts by active
 * accounts, routes trimmed by `feedSerialization` (viewer = nobody), and no
 * per-viewer fields beyond `false` defaults.
 */

export const PUBLIC_FEED_MAX = 30
const PUBLIC_FEED_IDS_KEY = `${CACHE_PREFIX}public-feed:ids`
const PUBLIC_FEED_IDS_TTL_SEC = 300

const publicPostWhere: Prisma.PostWhereInput = {
  visibility: 'PUBLIC',
  hiddenAt: null,
  user: { status: 'ACTIVE', deletedAt: null },
}

const publicPostSelect = {
  id: true,
  userId: true,
  content: true,
  imageUrl: true,
  locationLabel: true,
  createdAt: true,
  featuredAt: true,
  user: {
    select: {
      userId: true,
      username: true,
      name: true,
      type: true,
      documents: profilePictureDocs,
    },
  },
  activity: { select: feedListActivitySelect },
  _count: { select: { likes: true, comments: true } },
} satisfies Prisma.PostSelect

type PublicPostRow = Prisma.PostGetPayload<{ select: typeof publicPostSelect }>

async function curatedPostIds(): Promise<string[]> {
  try {
    const hit = await cacheGet<string[]>(PUBLIC_FEED_IDS_KEY)
    if (hit) return hit
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'public feed id cache read failed (fail-open)')
  }

  const featured = await db.post.findMany({
    where: { ...publicPostWhere, featuredAt: { not: null } },
    orderBy: { featuredAt: 'desc' },
    take: PUBLIC_FEED_MAX,
    select: { id: true },
  })
  const ids = featured.map((p) => p.id)

  if (ids.length < PUBLIC_FEED_MAX) {
    const fill = await db.post.findMany({
      where: {
        ...publicPostWhere,
        featuredAt: null,
        OR: [{ imageUrl: { not: null } }, { activityId: { not: null } }],
      },
      orderBy: { createdAt: 'desc' },
      take: PUBLIC_FEED_MAX - ids.length,
      select: { id: true },
    })
    ids.push(...fill.map((p) => p.id))
  }

  try {
    await cacheSet(PUBLIC_FEED_IDS_KEY, ids, PUBLIC_FEED_IDS_TTL_SEC)
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'public feed id cache write failed')
  }
  return ids
}

async function serializePublicPosts(rows: PublicPostRow[]) {
  const imageUrls = await batchResolvePostImageUrls(rows.map((r) => r.imageUrl))
  return rows.map((row, idx) => {
    const { _count, featuredAt, userId: _userId, ...rest } = row
    void _userId
    const activity = serializeActivityForFeedWithViewer(row.activity, '')
    return {
      ...rest,
      user: toPostAuthorUser(row.user),
      // Detail pages need an account; the reel shows the summary card only.
      activity: activity ? { ...activity, canOpenDetail: false } : null,
      imageUrl: imageUrls[idx] ?? null,
      featured: featuredAt != null,
      _count: { likes: _count.likes, comments: _count.comments, saves: 0 },
      likedByMe: false,
      repostedByMe: false,
      viewerFollowsAuthor: false,
    }
  })
}

export async function listPublicFeed(query: { cursor?: number; limit: number }) {
  const ids = await curatedPostIds()
  const start = Math.max(0, query.cursor ?? 0)
  const pageIds = ids.slice(start, start + query.limit)
  if (pageIds.length === 0) return { items: [], nextCursor: null, total: ids.length }

  const rows = await db.post.findMany({
    where: { id: { in: pageIds }, ...publicPostWhere },
    select: publicPostSelect,
  })
  // `in` does not keep order — restore the curated order (and drop anything
  // made private since the id list was cached).
  const byId = new Map(rows.map((r) => [r.id, r]))
  const ordered = pageIds.map((id) => byId.get(id)).filter((r): r is PublicPostRow => !!r)

  const end = start + pageIds.length
  return {
    items: await serializePublicPosts(ordered),
    nextCursor: end < ids.length ? end : null,
    total: ids.length,
  }
}

export async function getPublicPost(postId: string) {
  const row = await db.post.findFirst({
    where: { id: postId, ...publicPostWhere },
    select: publicPostSelect,
  })
  if (!row) throw new AppError('Post not found', 404, 'POST_NOT_FOUND_404')
  const [post] = await serializePublicPosts([row])
  return post
}

/* ---------------------------------------------------------------- admin -- */

/** Drop the cached reel so admin changes show up on the next guest request. */
export async function invalidatePublicFeed(): Promise<void> {
  await cacheDel(PUBLIC_FEED_IDS_KEY).catch(() => {})
}

/**
 * Every post, for moderation and curation. `featured` narrows to (not) picked
 * posts — those are public by definition; `visibility` filters the rest.
 */
export async function listPostsForAdmin(query: {
  page: number
  limit: number
  featured?: boolean
  hidden?: boolean
  visibility?: 'PUBLIC' | 'FRIENDS' | 'PRIVATE'
  search?: string
  actorType: UserType
}) {
  // Team members only see friends-only and private posts once someone has
  // reported them (or staff have already hidden them).
  const staffCanSee: Prisma.PostWhereInput =
    query.actorType === 'SUPER_ADMIN'
      ? {}
      : { OR: [{ visibility: 'PUBLIC' }, { reports: { some: {} } }, { hiddenAt: { not: null } }] }
  const where: Prisma.PostWhereInput = {
    ...staffCanSee,
    ...(query.hidden ? { hiddenAt: { not: null } } : {}),
    ...(query.featured !== undefined ? publicPostWhere : {}),
    ...(query.featured === true ? { featuredAt: { not: null } } : {}),
    ...(query.featured === false ? { featuredAt: null } : {}),
    ...(query.visibility ? { visibility: query.visibility } : {}),
    ...(query.search
      ? {
          AND: {
            OR: [
              { content: { contains: query.search, mode: 'insensitive' } },
              { user: { username: { contains: query.search, mode: 'insensitive' } } },
            ],
          },
        }
      : {}),
  }
  const [rows, total] = await Promise.all([
    db.post.findMany({
      where,
      orderBy: query.featured === true ? { featuredAt: 'desc' } : { createdAt: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: {
        id: true,
        content: true,
        imageUrl: true,
        visibility: true,
        createdAt: true,
        featuredAt: true,
        hiddenAt: true,
        activityId: true,
        user: { select: { username: true, name: true, status: true, deletedAt: true } },
        _count: { select: { likes: true, comments: true, reports: true } },
      },
    }),
    db.post.count({ where }),
  ])
  const imageUrls = await batchResolvePostImageUrls(rows.map((r) => r.imageUrl))
  return {
    items: rows.map((row, idx) => ({
      id: row.id,
      content: row.content,
      imageUrl: imageUrls[idx] ?? null,
      visibility: row.visibility,
      createdAt: row.createdAt,
      featuredAt: row.featuredAt,
      hiddenAt: row.hiddenAt,
      author: {
        username: row.user.username,
        name: row.user.name,
        active: row.user.status === 'ACTIVE' && row.user.deletedAt == null,
      },
      hasRoute: row.activityId != null,
      likes: row._count.likes,
      comments: row._count.comments,
      reports: row._count.reports,
    })),
    total,
    page: query.page,
    limit: query.limit,
  }
}

export async function setPostFeatured(postId: string, featured: boolean) {
  const post = await db.post.findFirst({ where: { id: postId, ...publicPostWhere }, select: { id: true } })
  if (!post) {
    throw new AppError('Only public posts by active accounts can be featured', 404, 'POST_NOT_FOUND_404')
  }
  const updated = await db.post.update({
    where: { id: postId },
    data: { featuredAt: featured ? new Date() : null },
    select: { id: true, featuredAt: true },
  })
  await invalidatePublicFeed()
  return updated
}
