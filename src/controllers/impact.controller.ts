import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as impactService from '../services/impact.service.js'
import * as proInterestService from '../services/pro-interest.service.js'

export const getAdminImpact = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await impactService.getImpactReport()
  return response(c, 200, 'Impact report retrieved successfully', data)
}

export const getPublicCommunityStats = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await impactService.getCommunityStats()
  return response(c, 200, 'Community stats retrieved successfully', data)
}

export const getMyProInterest = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await proInterestService.getProInterest(c.get('user').userId)
  return response(c, 200, 'Pro interest retrieved successfully', data)
}

export const registerMyProInterest = async (c: Context<AppEnv>): Promise<Response> => {
  const { plan } = c.get('validatedBody') as { plan: string }
  const data = await proInterestService.registerProInterest(c.get('user').userId, plan)
  return response(c, 200, 'Thanks for your interest', data)
}

export const withdrawMyProInterest = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await proInterestService.withdrawProInterest(c.get('user').userId)
  return response(c, 200, 'Interest withdrawn', data)
}
