import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import { AppError } from '../errors/AppError.js'
import * as meService from '../services/me.service.js'
import * as documentsService from '../services/documents.service.js'
import type { PaginationQuery } from '../validations/shared/paginationSchema.js'

export const getMyStudent = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const student = await meService.getMyStudent(user.userId)
  return response(c, 200, 'Student data retrieved successfully', student)
}

export const updateMyStudent = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { mykadNumber?: string | null }
  const user = c.get('user')
  const updated = await meService.updateMyStudent(user.userId, data)
  return response(c, 200, 'Student data updated successfully', updated)
}

export const getMyCourse = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const course = await meService.getMyCourse(user.userId)
  if (!course) {
    return response(c, 200, 'No course assigned', null)
  }
  return response(c, 200, 'Course retrieved successfully', course)
}

export const getMyLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const lecturer = await meService.getMyLecturer(user.userId)
  return response(c, 200, 'Lecturer data retrieved successfully', lecturer)
}

export const updateMyLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { mykadNumber?: string | null }
  const user = c.get('user')
  const updated = await meService.updateMyLecturer(user.userId, data)
  return response(c, 200, 'Lecturer data updated successfully', updated)
}

export const getMyHeadLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const hl = await meService.getMyHeadLecturer(user.userId)
  return response(c, 200, 'Head lecturer data retrieved successfully', hl)
}

export const updateMyHeadLecturer = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as { mykadNumber?: string | null }
  const user = c.get('user')
  const updated = await meService.updateMyHeadLecturer(user.userId, data)
  return response(c, 200, 'Head lecturer data updated successfully', updated)
}

export const getMyStudents = async (c: Context<AppEnv>): Promise<Response> => {
  const { page, limit } = c.get('validatedQuery') as PaginationQuery
  const user = c.get('user')
  const { items, total } = await meService.getMyStudents(user.userId, page, limit)
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Students retrieved successfully', items, null, [], meta, links)
}

export const getMyDocuments = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const entity = await meService.getEntityRecord(user.userId, user.type)
  if (!entity) {
    return response(c, 200, 'Documents retrieved successfully', [])
  }

  const docs = await documentsService.getDocumentsByEntity(entity.entityId, user.type)
  const serialized = await Promise.all(docs.map((d: Parameters<typeof documentsService.serializeDocument>[0]) => documentsService.serializeDocument(d)))
  return response(c, 200, 'Documents retrieved successfully', serialized)
}

export const uploadMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const file = c.get('uploadedFile')
  if (!file) throw new AppError('No file uploaded', 400, 'NO_FILE_400')

  const user = c.get('user')
  const entity = await meService.getEntityRecord(user.userId, user.type)
  if (!entity) throw new AppError(meService.entityNotFoundMessage(user.type), 404, 'RECORD_NOT_FOUND_404')

  const { category } = c.get('validatedBody') as { category: string }

  const doc = await documentsService.createDocument(file, {
    entityId: entity.entityId,
    entityType: user.type,
    category,
    relationField: `${entity.model}Id`,
    relationId: entity.entityId,
  })

  return response(c, 201, 'Document uploaded successfully', await documentsService.serializeDocument(doc))
}

export const patchMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const { documentId } = c.get('validatedParams') as { documentId: string }
  const { originalName } = c.get('validatedBody') as { originalName: string }
  const user = c.get('user')
  const entity = await meService.getEntityRecord(user.userId, user.type)
  if (!entity) {
    throw new AppError(meService.entityNotFoundMessage(user.type), 404, 'RECORD_NOT_FOUND_404')
  }

  const doc = await documentsService.updateDocumentOriginalName(documentId, originalName, {
    entityId: entity.entityId,
    entityType: user.type,
  })
  return response(c, 200, 'Document updated successfully', await documentsService.serializeDocument(doc))
}

export const deleteMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const { documentId } = c.get('validatedParams') as { documentId: string }
  const user = c.get('user')
  const entity = await meService.getEntityRecord(user.userId, user.type)
  if (!entity) {
    throw new AppError(meService.entityNotFoundMessage(user.type), 404, 'RECORD_NOT_FOUND_404')
  }

  const doc = await documentsService.getDocumentById(documentId)
  if (doc.entityId !== entity.entityId || doc.entityType !== user.type) {
    throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND_404')
  }

  await documentsService.removeStoredFile(doc)
  await documentsService.softDeleteDocument(documentId)
  return c.body(null, 204)
}
