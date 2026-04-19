import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as headLecturersService from '../services/headLecturers.service.js'
import { serializeWithDocuments } from '../services/documents.service.js'
import { enrichWithAuthUser, enrichWithAuthUsers } from '../services/auth/enrichAuthUser.js'
import type { PaginationQuery } from '../validations/shared/paginationSchema.js'

export const getAllHeadLecturers = async (c: Context<AppEnv>): Promise<Response> => {
  const { page, limit } = c.get('validatedQuery') as PaginationQuery
  const { items, total } = await headLecturersService.getAll(page, limit)
  const enriched = await enrichWithAuthUsers(items)
  const serialized = await Promise.all(enriched.map((item) => serializeWithDocuments(item as { documents?: unknown[] })))
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Head lecturers retrieved successfully', serialized, null, [], meta, links)
}

export const getHeadLecturerById = async (c: Context<AppEnv>): Promise<Response> => {
  const { headLecturerId } = c.get('validatedParams') as { headLecturerId: string }
  const hl = await headLecturersService.getById(headLecturerId)
  const enriched = await enrichWithAuthUser(hl)
  return response(c, 200, 'Head lecturer retrieved successfully', await serializeWithDocuments(enriched))
}

export const createHeadLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as Parameters<typeof headLecturersService.create>[0]
  const hl = await headLecturersService.create(data)
  const enriched = await enrichWithAuthUser(hl)
  return response(c, 201, 'Head lecturer created successfully', enriched)
}

export const updateHeadLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const { headLecturerId } = c.get('validatedParams') as { headLecturerId: string }
  const data = c.get('validatedBody') as Parameters<typeof headLecturersService.update>[1]
  const hl = await headLecturersService.update(headLecturerId, data)
  const enriched = await enrichWithAuthUser(hl)
  return response(c, 200, 'Head lecturer updated successfully', enriched)
}

export const deleteHeadLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const { headLecturerId } = c.get('validatedParams') as { headLecturerId: string }
  await headLecturersService.remove(headLecturerId)
  return c.body(null, 204)
}
