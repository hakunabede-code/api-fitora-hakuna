import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as activitiesService from '../services/activities.service.js'

export const listActivities = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as {
    page: number
    limit: number
    userId?: string
    publicOnly?: boolean
  }
  const { items, total } = await activitiesService.listActivities(user.userId, user.type, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Activities retrieved successfully', items, null, [], meta, links)
}

export const listExploreRoutes = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const q = c.get('validatedQuery') as { page: number; limit: number }
  const { items, total } = await activitiesService.listExploreRoutes(user.userId, q)
  const { meta, links } = buildPagination(c, q.page, q.limit, total)
  return response(c, 200, 'Routes retrieved successfully', items, null, [], meta, links)
}

export const createActivity = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as {
    type: 'RUNNING' | 'CYCLING' | 'WALKING' | 'HIKING'
    title: string
    distance: number
    duration: number
    calories: number
    avgPace: number
    avgSpeed: number
    elevGain: number
    route: unknown
    splits?: unknown | null
    isPublic?: boolean
    startedAt: string
    endedAt: string
  }
  const row = await activitiesService.createActivity(user.userId, user.type, {
    ...body,
    route: body.route as Parameters<typeof activitiesService.createActivity>[2]['route'],
    splits: body.splits ?? null,
    startedAt: new Date(body.startedAt),
    endedAt: new Date(body.endedAt),
  })
  return response(c, 201, 'Activity created successfully', row)
}

export const getActivity = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const row = await activitiesService.getActivityById(id, user.userId, user.type)
  return response(c, 200, 'Activity retrieved successfully', row)
}

export const patchActivity = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  const body = c.get('validatedBody') as Record<string, unknown>
  const data: Parameters<typeof activitiesService.updateActivity>[3] = {}
  if (body.type !== undefined) data.type = body.type as typeof data.type
  if (body.title !== undefined) data.title = body.title as string
  if (body.distance !== undefined) data.distance = body.distance as number
  if (body.duration !== undefined) data.duration = body.duration as number
  if (body.calories !== undefined) data.calories = body.calories as number
  if (body.avgPace !== undefined) data.avgPace = body.avgPace as number
  if (body.avgSpeed !== undefined) data.avgSpeed = body.avgSpeed as number
  if (body.elevGain !== undefined) data.elevGain = body.elevGain as number
  if (body.route !== undefined) data.route = body.route as typeof data.route
  if (body.splits !== undefined) data.splits = body.splits as typeof data.splits
  if (body.isPublic !== undefined) data.isPublic = body.isPublic as boolean
  if (body.startedAt !== undefined) data.startedAt = new Date(body.startedAt as string)
  if (body.endedAt !== undefined) data.endedAt = new Date(body.endedAt as string)

  const row = await activitiesService.updateActivity(id, user.userId, user.type, data)
  return response(c, 200, 'Activity updated successfully', row)
}

export const deleteActivity = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as { id: string }
  await activitiesService.deleteActivity(id, user.userId, user.type)
  return c.body(null, 204)
}
