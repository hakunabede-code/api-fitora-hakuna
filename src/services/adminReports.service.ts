import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { batchResolvePostImageUrls } from './postImageUrl.service.js'

/** Posts with at least one open report, most recently reported first. Hiding a post deals with its reports. */
export async function listReportedPosts(query: { page: number; limit: number }) {
  const { page, limit } = query
  const [groups, total] = await Promise.all([
    db.postReport.groupBy({
      by: ['postId'],
      where: { post: { hiddenAt: null } },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.post.count({ where: { hiddenAt: null, reports: { some: {} } } }),
  ])

  const postIds = groups.map((g) => g.postId)
  const rows = await db.post.findMany({
    where: { id: { in: postIds } },
    select: {
      id: true,
      content: true,
      imageUrl: true,
      visibility: true,
      createdAt: true,
      activityId: true,
      user: { select: { username: true, status: true, deletedAt: true } },
      reports: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          category: true,
          details: true,
          createdAt: true,
          reporter: { select: { username: true } },
        },
      },
    },
  })
  const imageUrls = await batchResolvePostImageUrls(rows.map((r) => r.imageUrl))
  const byId = new Map(rows.map((row, idx) => [row.id, { row, imageUrl: imageUrls[idx] ?? null }]))

  const items = postIds.flatMap((id) => {
    const found = byId.get(id)
    if (!found) return []
    const { row, imageUrl } = found
    return [
      {
        id: row.id,
        content: row.content,
        imageUrl,
        visibility: row.visibility,
        createdAt: row.createdAt,
        hasRoute: row.activityId != null,
        author: {
          username: row.user.username,
          active: row.user.status === 'ACTIVE' && row.user.deletedAt == null,
        },
        reports: row.reports.map((r) => ({
          id: r.id,
          category: r.category,
          details: r.details,
          createdAt: r.createdAt,
          reporter: r.reporter.username,
        })),
      },
    ]
  })
  return { items, total, page, limit }
}

/** "Looked at it, nothing wrong": clears the reports and keeps the post. */
export async function dismissReports(postId: string) {
  const { count } = await db.postReport.deleteMany({ where: { postId } })
  if (count === 0) throw new AppError('This post has no open reports', 404, 'NO_OPEN_REPORTS_404')
  return { postId, dismissed: count }
}

/** Profiles with at least one open report, most recently reported first. */
export async function listReportedUsers(query: { page: number; limit: number }) {
  const { page, limit } = query
  const [groups, total] = await Promise.all([
    db.userReport.groupBy({
      by: ['reportedUserId'],
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.user.count({ where: { reportsReceived: { some: {} } } }),
  ])

  const userIds = groups.map((g) => g.reportedUserId)
  const rows = await db.user.findMany({
    where: { userId: { in: userIds } },
    select: {
      userId: true,
      username: true,
      status: true,
      deletedAt: true,
      reportsReceived: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          category: true,
          details: true,
          createdAt: true,
          reporter: { select: { username: true } },
        },
      },
    },
  })
  const byId = new Map(rows.map((row) => [row.userId, row]))

  const items = userIds.flatMap((id) => {
    const row = byId.get(id)
    if (!row) return []
    return [
      {
        userId: row.userId,
        username: row.username,
        active: row.status === 'ACTIVE' && row.deletedAt == null,
        reports: row.reportsReceived.map((r) => ({
          id: r.id,
          category: r.category,
          details: r.details,
          createdAt: r.createdAt,
          reporter: r.reporter.username,
        })),
      },
    ]
  })
  return { items, total, page, limit }
}

/** "Looked at it, nothing wrong": clears the reports and leaves the account alone. */
export async function dismissUserReports(userId: string) {
  const { count } = await db.userReport.deleteMany({ where: { reportedUserId: userId } })
  if (count === 0) throw new AppError('This profile has no open reports', 404, 'NO_OPEN_REPORTS_404')
  const user = await db.user.findUnique({ where: { userId }, select: { username: true } })
  return { userId, dismissed: count, username: user?.username ?? null }
}

/** Username of a post's author, for the activity log. Read before a delete. */
export async function postAuthorUsername(postId: string): Promise<string | null> {
  const post = await db.post.findUnique({
    where: { id: postId },
    select: { user: { select: { username: true } } },
  })
  return post?.user.username ?? null
}
