import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as trainerReviewsService from '../services/trainerReviews.service.js'
import * as trainersDirectoryService from '../services/trainersDirectory.service.js'
import type { SubmitTrainerReviewDto } from '../validations/trainers.validation.js'

export const searchTrainers = async (c: Context<AppEnv>): Promise<Response> => {
  const q = c.get('validatedQuery') as {
    q?: string
    specialization?: string
    sortBy: 'clients' | 'likes'
    page: number
    limit: number
  }
  const { items, total } = await trainersDirectoryService.searchTrainers(q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Trainers retrieved successfully', items, null, [], meta, links)
}

export const listTrainerReviews = async (c: Context<AppEnv>): Promise<Response> => {
  const { trainerId } = c.get('validatedParams') as { trainerId: string }
  const q = c.get('validatedQuery') as { page: number; limit: number; rating?: number }
  const { items, total } = await trainerReviewsService.listTrainerReviews(trainerId, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Trainer reviews retrieved successfully', items, null, [], meta, links)
}

export const getMyTrainerReview = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { trainerId } = c.get('validatedParams') as { trainerId: string }
  const review = await trainerReviewsService.getMyTrainerReview(user.userId, trainerId)
  return response(c, 200, 'OK', { review })
}

export const submitTrainerReview = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { trainerId } = c.get('validatedParams') as { trainerId: string }
  const body = c.get('validatedBody') as SubmitTrainerReviewDto
  const review = await trainerReviewsService.submitTrainerReview(user.userId, trainerId, body)
  return response(c, 201, 'Review submitted successfully', review)
}

export const updateMyTrainerReview = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { trainerId } = c.get('validatedParams') as { trainerId: string }
  const body = c.get('validatedBody') as SubmitTrainerReviewDto
  const review = await trainerReviewsService.updateMyTrainerReview(user.userId, trainerId, body)
  return response(c, 200, 'Review updated successfully', review)
}

export const deleteMyTrainerReview = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { trainerId } = c.get('validatedParams') as { trainerId: string }
  const result = await trainerReviewsService.deleteMyTrainerReview(user.userId, trainerId)
  return response(c, 200, 'Review removed successfully', result)
}
