import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { AppError } from '../errors/AppError.js'
import * as documentsService from '../services/documents.service.js'
import {
  assertCanAccessLecturerEntity,
  assertCanAccessStudent,
  assertCanAccessHeadLecturerEntity,
  assertCanAccessDocumentOwner,
} from '../helpers/resourceAccess.js'
import type { UserType } from '@prisma/client'

const requireFile = (c: Context<AppEnv>) => {
  const file = c.get('uploadedFile')
  if (!file) throw new AppError('No file uploaded', 400, 'NO_FILE_400')
  return file
}

type EntityConfig = {
  paramName: string
  entityType: 'STUDENT' | 'LECTURER' | 'HEAD_LECTURER'
  relationField: string
  assertAccess: (actorType: UserType, actorUserId: string, entityId: string) => Promise<void>
}

const ENTITY_CONFIGS: Record<string, EntityConfig> = {
  student: {
    paramName: 'studentId',
    entityType: 'STUDENT',
    relationField: 'studentId',
    assertAccess: assertCanAccessStudent,
  },
  lecturer: {
    paramName: 'lecturerId',
    entityType: 'LECTURER',
    relationField: 'lecturerId',
    assertAccess: assertCanAccessLecturerEntity,
  },
  headLecturer: {
    paramName: 'headLecturerId',
    entityType: 'HEAD_LECTURER',
    relationField: 'headLecturerId',
    assertAccess: assertCanAccessHeadLecturerEntity,
  },
}

function buildEntityHandlers(config: EntityConfig) {
  const upload = async (c: Context<AppEnv>): Promise<Response> => {
    const entityId = (c.get('validatedParams') as Record<string, string>)[config.paramName]
    const user = c.get('user')
    await config.assertAccess(user.type, user.userId, entityId)
    const file = requireFile(c)
    const { category } = c.get('validatedBody') as { category: string }

    const doc = await documentsService.createDocument(file, {
      entityId,
      entityType: config.entityType,
      category,
      relationField: config.relationField,
      relationId: entityId,
    })
    return response(c, 201, 'Document uploaded successfully', await documentsService.serializeDocument(doc))
  }

  const list = async (c: Context<AppEnv>): Promise<Response> => {
    const entityId = (c.get('validatedParams') as Record<string, string>)[config.paramName]
    const user = c.get('user')
    await config.assertAccess(user.type, user.userId, entityId)
    const docs = await documentsService.getDocumentsByEntity(entityId, config.entityType)
    const serialized = await Promise.all(docs.map((d: Parameters<typeof documentsService.serializeDocument>[0]) => documentsService.serializeDocument(d)))
    return response(c, 200, 'Documents retrieved successfully', serialized)
  }

  return { upload, list }
}

const studentHandlers = buildEntityHandlers(ENTITY_CONFIGS.student)
const lecturerHandlers = buildEntityHandlers(ENTITY_CONFIGS.lecturer)
const headLecturerHandlers = buildEntityHandlers(ENTITY_CONFIGS.headLecturer)

export const uploadStudentDocument = studentHandlers.upload
export const getStudentDocuments = studentHandlers.list
export const uploadLecturerDocument = lecturerHandlers.upload
export const getLecturerDocuments = lecturerHandlers.list
export const uploadHeadLecturerDocument = headLecturerHandlers.upload
export const getHeadLecturerDocuments = headLecturerHandlers.list

export const deleteDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const { documentId } = c.get('validatedParams') as { documentId: string }
  const user = c.get('user')
  const doc = await documentsService.getDocumentById(documentId)
  await assertCanAccessDocumentOwner(user.type, user.userId, doc.entityType, doc.entityId)
  await documentsService.removeStoredFile(doc)
  await documentsService.softDeleteDocument(documentId)
  return c.body(null, 204)
}
