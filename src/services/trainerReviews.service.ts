import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { profilePictureDocs } from './auth/userPayload.js'

const reviewSelect = {
  id: true,
  rating: true,
  comment: true,
  createdAt: true,
  reviewer: {
    select: {
      userId: true,
      username: true,
      name: true,
      documents: profilePictureDocs,
    },
  },
} as const

function mapReviewRow(row: {
  id: string
  rating: number
  comment: string | null
  createdAt: Date
  reviewer: {
    userId: string
    username: string
    name: string | null
    documents: { fileUrl: string | null }[]
  }
}) {
  return {
    id: row.id,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.createdAt.toISOString(),
    reviewer: {
      userId: row.reviewer.userId,
      username: row.reviewer.username,
      name: row.reviewer.name,
      profilePictureUrl: row.reviewer.documents[0]?.fileUrl?.trim() || null,
    },
  }
}

export async function resolveApprovedTrainer(trainerId: string) {
  const trainer = await db.trainerProfile.findFirst({
    where: {
      id: trainerId,
      status: 'APPROVED',
      user: { deletedAt: null, status: 'ACTIVE' },
    },
    select: { id: true, userId: true },
  })
  if (!trainer) {
    throw new AppError('Trainer not found', 404, 'TRAINER_NOT_FOUND_404')
  }
  return trainer
}

export async function listTrainerReviews(
  trainerId: string,
  query: { page: number; limit: number; rating?: number },
) {
  await resolveApprovedTrainer(trainerId)
  const where = query.rating ? { trainerId, rating: query.rating } : { trainerId }
  const skip = (query.page - 1) * query.limit
  const [rows, total] = await Promise.all([
    db.trainerReview.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
      select: reviewSelect,
    }),
    db.trainerReview.count({ where }),
  ])
  return { items: rows.map(mapReviewRow), total }
}

export async function getMyTrainerReview(reviewerId: string, trainerId: string) {
  const trainer = await resolveApprovedTrainer(trainerId)
  if (trainer.userId === reviewerId) {
    throw new AppError('You cannot review yourself', 400, 'TRAINER_REVIEW_SELF_400')
  }
  const row = await db.trainerReview.findUnique({
    where: {
      trainerId_reviewerId: { trainerId, reviewerId },
    },
    select: reviewSelect,
  })
  return row ? mapReviewRow(row) : null
}

export async function submitTrainerReview(
  reviewerId: string,
  trainerId: string,
  dto: { rating: number; comment: string | null },
) {
  const trainer = await resolveApprovedTrainer(trainerId)
  if (trainer.userId === reviewerId) {
    throw new AppError('You cannot review yourself', 400, 'TRAINER_REVIEW_SELF_400')
  }
  try {
    const row = await db.trainerReview.create({
      data: {
        trainerId,
        reviewerId,
        rating: dto.rating,
        comment: dto.comment,
      },
      select: reviewSelect,
    })
    return mapReviewRow(row)
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new AppError(
        'You have already reviewed this trainer. Edit your existing review instead.',
        409,
        'TRAINER_REVIEW_EXISTS_409',
      )
    }
    throw e
  }
}

export async function updateMyTrainerReview(
  reviewerId: string,
  trainerId: string,
  dto: { rating: number; comment: string | null },
) {
  await resolveApprovedTrainer(trainerId)
  const existing = await db.trainerReview.findUnique({
    where: {
      trainerId_reviewerId: { trainerId, reviewerId },
    },
    select: { id: true },
  })
  if (!existing) {
    throw new AppError('Review not found', 404, 'TRAINER_REVIEW_NOT_FOUND_404')
  }
  const row = await db.trainerReview.update({
    where: { id: existing.id },
    data: {
      rating: dto.rating,
      comment: dto.comment,
    },
    select: reviewSelect,
  })
  return mapReviewRow(row)
}

export async function deleteMyTrainerReview(reviewerId: string, trainerId: string) {
  await resolveApprovedTrainer(trainerId)
  const result = await db.trainerReview.deleteMany({
    where: { trainerId, reviewerId },
  })
  if (result.count === 0) {
    throw new AppError('Review not found', 404, 'TRAINER_REVIEW_NOT_FOUND_404')
  }
  return { removed: true }
}
