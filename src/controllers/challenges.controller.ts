import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as challengesService from '../services/challenges.service.js'
import * as adminAuditService from '../services/adminAudit.service.js'
import type { CreateChallengeBody, UpdateChallengeBody } from '../validations/challenges.validation.js'

// ------------------------------------------------------------------ guests --

export const listPublicChallenges = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await challengesService.listChallenges()
  return response(c, 200, 'Challenges retrieved successfully', data)
}

export const getPublicChallenge = async (c: Context<AppEnv>): Promise<Response> => {
  const { id } = c.get('validatedParams') as { id: string }
  const data = await challengesService.getChallenge(id)
  return response(c, 200, 'Challenge retrieved successfully', data)
}

// ----------------------------------------------------------------- members --

export const listChallenges = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await challengesService.listChallenges(c.get('user').userId)
  return response(c, 200, 'Challenges retrieved successfully', data)
}

export const getChallenge = async (c: Context<AppEnv>): Promise<Response> => {
  const { id } = c.get('validatedParams') as { id: string }
  const data = await challengesService.getChallenge(id, c.get('user').userId)
  return response(c, 200, 'Challenge retrieved successfully', data)
}

export const joinChallenge = async (c: Context<AppEnv>): Promise<Response> => {
  const { id } = c.get('validatedParams') as { id: string }
  const data = await challengesService.joinChallenge(id, c.get('user').userId)
  return response(c, 200, 'Joined the challenge', data)
}

export const leaveChallenge = async (c: Context<AppEnv>): Promise<Response> => {
  const { id } = c.get('validatedParams') as { id: string }
  const data = await challengesService.leaveChallenge(id, c.get('user').userId)
  return response(c, 200, 'Left the challenge', data)
}

// -------------------------------------------------------------- backoffice --

export const listAdminChallenges = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await challengesService.listAdminChallenges()
  return response(c, 200, 'Challenges retrieved successfully', data)
}

export const createAdminChallenge = async (c: Context<AppEnv>): Promise<Response> => {
  const actor = c.get('user')
  const body = c.get('validatedBody') as CreateChallengeBody
  const data = await challengesService.createChallenge(actor.userId, body)
  await adminAuditService.recordAdminAction(actor, {
    action: 'CHALLENGE_CREATED',
    targetType: 'CHALLENGE',
    targetId: data.id,
    summary: `Created challenge "${data.title}"`,
  })
  return response(c, 201, 'Challenge created', data)
}

export const patchAdminChallenge = async (c: Context<AppEnv>): Promise<Response> => {
  const actor = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const body = c.get('validatedBody') as UpdateChallengeBody
  const data = await challengesService.updateChallenge(id, body)
  const action = body.isActive === false ? 'CHALLENGE_CLOSED' : body.isActive === true ? 'CHALLENGE_REOPENED' : 'CHALLENGE_UPDATED'
  await adminAuditService.recordAdminAction(actor, {
    action,
    targetType: 'CHALLENGE',
    targetId: id,
    summary: `${action === 'CHALLENGE_CLOSED' ? 'Closed' : action === 'CHALLENGE_REOPENED' ? 'Reopened' : 'Edited'} challenge "${data.title}"`,
  })
  return response(c, 200, 'Challenge updated', data)
}
