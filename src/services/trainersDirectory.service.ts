import { Prisma, type Prisma as PrismaTypes } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { withPublicTrainerProfile } from './follows.service.js'
import { profilePictureDocs } from './auth/userPayload.js'

const trainerSearchUserSelect = {
  userId: true,
  username: true,
  name: true,
  type: true,
  documents: profilePictureDocs,
  profile: {
    select: {
      bio: true,
      state: true,
    },
  },
  trainerProfile: {
    where: { status: 'APPROVED' as const },
    select: {
      id: true,
      tagline: true,
      bio: true,
      yearsExp: true,
      area: true,
      specializations: true,
      gymName: true,
      offersOnline: true,
      offersInPerson: true,
      totalClients: true,
      responseRate: true,
      reviews: {
        select: { rating: true },
      },
    },
  },
  _count: {
    select: {
      followers: true,
      following: true,
    },
  },
} as const

export type TrainerSearchSortBy = 'clients' | 'likes'

export async function searchTrainers(query: {
  q?: string
  specialization?: string
  sortBy?: TrainerSearchSortBy
  page: number
  limit: number
}) {
  const term = query.q?.trim()
  const sortBy = query.sortBy ?? 'clients'
  const where: PrismaTypes.TrainerProfileWhereInput = {
    status: 'APPROVED',
    user: { deletedAt: null, status: 'ACTIVE', type: 'TRAINER' },
  }

  if (query.specialization) {
    where.specializations = { has: query.specialization }
  }

  if (term) {
    where.OR = [
      { tagline: { contains: term, mode: 'insensitive' } },
      { area: { contains: term, mode: 'insensitive' } },
      { gymName: { contains: term, mode: 'insensitive' } },
      {
        user: {
          OR: [
            { username: { contains: term, mode: 'insensitive' } },
            { name: { contains: term, mode: 'insensitive' } },
          ],
        },
      },
      { specializations: { has: term.toLowerCase() } },
    ]
  }

  if (sortBy === 'likes' && !term && !query.specialization) {
    return searchTrainersByPostLikes(query.page, query.limit)
  }

  const skip = (query.page - 1) * query.limit

  const [profiles, total] = await Promise.all([
    db.trainerProfile.findMany({
      where,
      orderBy: [{ totalClients: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: query.limit,
      select: {
        user: {
          select: trainerSearchUserSelect,
        },
      },
    }),
    db.trainerProfile.count({ where }),
  ])

  const items = profiles
    .map((row) => row.user)
    .filter((u) => u.trainerProfile != null)
    .map((u) => withPublicTrainerProfile(u))

  return { items, total }
}

async function searchTrainersByPostLikes(page: number, limit: number) {
  const skip = (page - 1) * limit

  const baseFrom = Prisma.sql`
    FROM public.trainer_profiles tp
    INNER JOIN public.users u ON u.user_id = tp.user_id
    LEFT JOIN (
      SELECT p.user_id, COUNT(l.id)::int AS like_count
      FROM public.posts p
      INNER JOIN public.likes l ON l.post_id = p.id
      WHERE p.visibility = 'PUBLIC'::"PostVisibility"
      GROUP BY p.user_id
    ) pl ON pl.user_id = u.user_id
    WHERE tp.status = 'APPROVED'::"TrainerStatus"
      AND u.deleted_at IS NULL
      AND u.status = 'ACTIVE'::"UserStatus"
      AND u.type = 'TRAINER'::"UserType"
      AND COALESCE(pl.like_count, 0) > 0
  `

  const [idRows, countRows] = await Promise.all([
    db.$queryRaw<{ user_id: string }[]>(Prisma.sql`
      SELECT u.user_id
      ${baseFrom}
      ORDER BY COALESCE(pl.like_count, 0) DESC, tp.total_clients DESC, u.created_at DESC, u.user_id DESC
      LIMIT ${limit}
      OFFSET ${skip}
    `),
    db.$queryRaw<{ count: bigint }[]>(Prisma.sql`
      SELECT COUNT(*)::bigint AS count
      ${baseFrom}
    `),
  ])

  const total = Number(countRows[0]?.count ?? 0)
  const userIds = idRows.map((r) => r.user_id)
  if (userIds.length === 0) {
    return { items: [], total }
  }

  const users = await db.user.findMany({
    where: { userId: { in: userIds } },
    select: trainerSearchUserSelect,
  })
  const byId = new Map(users.map((u) => [u.userId, u]))
  const items = userIds
    .map((id) => byId.get(id))
    .filter((u): u is NonNullable<typeof u> => u != null && u.trainerProfile != null)
    .map((u) => withPublicTrainerProfile(u))

  return { items, total }
}
