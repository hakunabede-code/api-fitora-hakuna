import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import * as trainerService from '../services/trainer.service.js'
import type { ApplyTrainerDto } from '../validations/trainer.validation.js'

export const apply = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as ApplyTrainerDto
  const profile = await trainerService.applyAsTrainer(user.userId, body)
  return response(c, 201, 'Trainer application submitted successfully', profile)
}

export const updateApplication = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as ApplyTrainerDto
  const profile = await trainerService.updatePendingTrainerApplication(user.userId, body)
  return response(c, 200, 'Trainer application updated successfully', profile)
}

export const getMe = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const profile = await trainerService.getMyTrainerProfile(user.userId)
  return response(c, 200, 'Trainer profile retrieved successfully', profile)
}

export const updateMe = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as ApplyTrainerDto
  const profile = await trainerService.updateApprovedTrainerProfile(user.userId, body)
  return response(c, 200, 'Trainer profile updated successfully', profile)
}

export const payment = async (c: Context<AppEnv>): Promise<Response> => {
  if (!env.TRAINER_PAYMENTS_ENABLED) {
    throw new AppError(
      'Trainer payments are not yet enabled. Set TRAINER_PAYMENTS_ENABLED=true only after a real payment gateway (webhook-verified) is wired.',
      501,
      'TRAINER_PAYMENTS_NOT_IMPLEMENTED_501',
    )
  }
  const user = c.get('user')
  const profile = await trainerService.completePayment(user.userId)
  return response(c, 200, 'Trainer payment completed successfully', profile)
}
