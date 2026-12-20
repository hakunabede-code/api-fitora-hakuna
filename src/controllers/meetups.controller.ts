import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as meetupsService from '../services/meetups.service.js'
import * as adminAuditService from '../services/adminAudit.service.js'
import type { CreateMeetupBody } from '../validations/meetups.validation.js'

const idOf = (c: Context<AppEnv>) => (c.get('validatedParams') as { id: string }).id

export const listMeetups = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.listMeetups(c.get('user').userId)
  return response(c, 200, 'Sessions retrieved successfully', data)
}

export const getMeetup = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.getMeetup(idOf(c), c.get('user').userId)
  return response(c, 200, 'Session retrieved successfully', data)
}

export const createMeetup = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.createMeetup(c.get('user').userId, c.get('validatedBody') as CreateMeetupBody)
  return response(c, 201, 'Session created', data)
}

export const joinMeetup = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.joinMeetup(idOf(c), c.get('user').userId)
  return response(c, 200, 'Joined the session', data)
}

export const leaveMeetup = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.leaveMeetup(idOf(c), c.get('user').userId)
  return response(c, 200, 'Left the session', data)
}

export const cancelMeetup = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.cancelMeetup(idOf(c), c.get('user').userId)
  return response(c, 200, 'Session cancelled', data)
}

// -------------------------------------------------------------- backoffice --

export const listAdminMeetups = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.listAdminMeetups()
  return response(c, 200, 'Sessions retrieved successfully', data)
}

export const cancelAdminMeetup = async (c: Context<AppEnv>): Promise<Response> => {
  const data = await meetupsService.cancelMeetupAsAdmin(idOf(c))
  await adminAuditService.recordAdminAction(c.get('user'), {
    action: 'MEETUP_CANCELLED',
    targetType: 'MEETUP',
    targetId: data.id,
    summary: `Cancelled a group session by @${data.host.username ?? 'unknown'}`,
  })
  return response(c, 200, 'Session cancelled', data)
}
