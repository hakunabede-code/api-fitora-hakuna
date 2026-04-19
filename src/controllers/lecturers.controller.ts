import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as lecturersService from '../services/lecturers.service.js'
import { serializeWithDocuments } from '../services/documents.service.js'
import { enrichWithAuthUser, enrichWithAuthUsers } from '../services/auth/enrichAuthUser.js'
import type { PaginationQuery } from '../validations/shared/paginationSchema.js'

export const getAllLecturers = async (c: Context<AppEnv>): Promise<Response> => {
  const { page, limit } = c.get('validatedQuery') as PaginationQuery
  const { items, total } = await lecturersService.getAll(page, limit)
  const enriched = await enrichWithAuthUsers(items)
  const serialized = await Promise.all(enriched.map((item) => serializeWithDocuments(item as { documents?: unknown[] })))
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Lecturers retrieved successfully', serialized, null, [], meta, links)
}

export const getLecturerById = async (c: Context<AppEnv>): Promise<Response> => {
  const { lecturerId } = c.get('validatedParams') as { lecturerId: string }
  const lecturer = await lecturersService.getById(lecturerId)
  const enriched = await enrichWithAuthUser(lecturer)
  return response(c, 200, 'Lecturer retrieved successfully', await serializeWithDocuments(enriched))
}

export const createLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as Parameters<typeof lecturersService.create>[0]
  const lecturer = await lecturersService.create(data)
  const enriched = await enrichWithAuthUser(lecturer)
  return response(c, 201, 'Lecturer created successfully', enriched)
}

export const updateLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const { lecturerId } = c.get('validatedParams') as { lecturerId: string }
  const data = c.get('validatedBody') as Parameters<typeof lecturersService.update>[1]
  const lecturer = await lecturersService.update(lecturerId, data)
  const enriched = await enrichWithAuthUser(lecturer)
  return response(c, 200, 'Lecturer updated successfully', enriched)
}

export const deleteLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const { lecturerId } = c.get('validatedParams') as { lecturerId: string }
  await lecturersService.remove(lecturerId)
  return c.body(null, 204)
}
