import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../utils/response.js'
import { buildPagination } from '../utils/pagination.js'
import * as studentsService from '../services/students.service.js'
import { serializeWithDocuments } from '../services/documents.service.js'
import { enrichWithAuthUser, enrichWithAuthUsers, type ItemWithUser } from '../utils/enrichAuthUser.js'
import { assertCanAccessStudent } from '../utils/resourceAccess.js'
import type { studentQuerySchema } from '../validations/studentValidation.js'
import type { z } from 'zod'

type StudentQuery = z.infer<typeof studentQuerySchema>

export const getAllStudents = async (c: Context<AppEnv>): Promise<Response> => {
  const { page, limit, ...filters } = c.get('validatedQuery') as StudentQuery
  const user = c.get('user')
  const { items, total } = await studentsService.getAll(page, limit, filters, { type: user.type, userId: user.userId })
  const enriched = await enrichWithAuthUsers(items as ItemWithUser[])
  const serialized = await Promise.all(
    enriched.map((item) => serializeWithDocuments(item as { documents?: unknown[] })),
  )
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Students retrieved successfully', serialized, null, [], meta, links)
}

export const getStudentById = async (c: Context<AppEnv>): Promise<Response> => {
  const { studentId } = c.get('validatedParams') as { studentId: string }
  const user = c.get('user')
  await assertCanAccessStudent(user.type, user.userId, studentId)
  const student = await studentsService.getById(studentId)
  const enriched = await enrichWithAuthUser(student)
  return response(c, 200, 'Student retrieved successfully', await serializeWithDocuments(enriched))
}

export const createStudent = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as Parameters<typeof studentsService.create>[0]
  const student = await studentsService.create(data)
  const enriched = await enrichWithAuthUser(student)
  return response(c, 201, 'Student created successfully', enriched)
}

export const updateStudent = async (c: Context<AppEnv>): Promise<Response> => {
  const { studentId } = c.get('validatedParams') as { studentId: string }
  const data = c.get('validatedBody') as Parameters<typeof studentsService.update>[1]
  const student = await studentsService.update(studentId, data)
  const enriched = await enrichWithAuthUser(student)
  return response(c, 200, 'Student updated successfully', enriched)
}

export const deleteStudent = async (c: Context<AppEnv>): Promise<Response> => {
  const { studentId } = c.get('validatedParams') as { studentId: string }
  await studentsService.remove(studentId)
  return c.body(null, 204)
}
