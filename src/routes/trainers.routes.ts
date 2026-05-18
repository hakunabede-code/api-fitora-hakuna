import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/trainers.controller.js'
import {
  trainerIdParamsSchema,
  trainerReviewsListQuerySchema,
  trainerSearchQuerySchema,
  submitTrainerReviewSchema,
} from '../validations/trainers.validation.js'

const trainers = new Hono<AppEnv>()

trainers.get(
  '/search',
  authenticate,
  requireVerifiedEmail,
  validateZod(trainerSearchQuerySchema, 'query'),
  ctrl.searchTrainers,
)

trainers.get(
  '/:trainerId/reviews',
  validateZod(trainerIdParamsSchema, 'params'),
  validateZod(trainerReviewsListQuerySchema, 'query'),
  ctrl.listTrainerReviews,
)

trainers.use('*', authenticate, requireVerifiedEmail)

trainers.get(
  '/:trainerId/reviews/me',
  validateZod(trainerIdParamsSchema, 'params'),
  ctrl.getMyTrainerReview,
)
trainers.post(
  '/:trainerId/reviews',
  validateZod(trainerIdParamsSchema, 'params'),
  validateZod(submitTrainerReviewSchema, 'body'),
  ctrl.submitTrainerReview,
)
trainers.put(
  '/:trainerId/reviews/me',
  validateZod(trainerIdParamsSchema, 'params'),
  validateZod(submitTrainerReviewSchema, 'body'),
  ctrl.updateMyTrainerReview,
)
trainers.delete(
  '/:trainerId/reviews/me',
  validateZod(trainerIdParamsSchema, 'params'),
  ctrl.deleteMyTrainerReview,
)

export default trainers
