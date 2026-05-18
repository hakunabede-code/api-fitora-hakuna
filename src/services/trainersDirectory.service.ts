import type { Prisma } from '@prisma/client'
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

export async function searchTrainers(query: {
  q?: string
  specialization?: string
  page: number
  limit: number
}) {
  const term = query.q?.trim()
  const where: Prisma.TrainerProfileWhereInput = {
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
