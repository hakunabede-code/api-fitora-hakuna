import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as documentsController from '../controllers/documents.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { handleUpload } from '../middleware/upload.middleware.js'
import {
  documentIdParamsSchema, studentDocParamsSchema,
  lecturerDocParamsSchema, headLecturerDocParamsSchema, uploadCategorySchema,
} from '../validations/documentValidation.js'
import { timeout } from '../middleware/timeout.middleware.js'

const documents = new Hono<AppEnv>()

documents.use('*', authenticate, requireVerifiedEmail)

documents.post(
  '/students/:studentId/documents',
  authorize('HEAD_LECTURER'),
  validateZod(studentDocParamsSchema, 'params'),
  handleUpload(uploadCategorySchema),
  documentsController.uploadStudentDocument,
)
documents.get(
  '/students/:studentId/documents',
  authorize('LECTURER', 'HEAD_LECTURER'),
  validateZod(studentDocParamsSchema, 'params'),
  documentsController.getStudentDocuments,
)

documents.post(
  '/lecturers/:lecturerId/documents',
  authorize('LECTURER', 'HEAD_LECTURER'),
  validateZod(lecturerDocParamsSchema, 'params'),
  timeout(60_000),
  handleUpload(uploadCategorySchema),
  documentsController.uploadLecturerDocument,
)
documents.get(
  '/lecturers/:lecturerId/documents',
  authorize('LECTURER', 'HEAD_LECTURER'),
  validateZod(lecturerDocParamsSchema, 'params'),
  documentsController.getLecturerDocuments,
)

documents.post(
  '/head-lecturers/:headLecturerId/documents',
  authorize('HEAD_LECTURER'),
  validateZod(headLecturerDocParamsSchema, 'params'),
  timeout(60_000),
  handleUpload(uploadCategorySchema),
  documentsController.uploadHeadLecturerDocument,
)
documents.get(
  '/head-lecturers/:headLecturerId/documents',
  authorize('HEAD_LECTURER'),
  validateZod(headLecturerDocParamsSchema, 'params'),
  documentsController.getHeadLecturerDocuments,
)

documents.delete(
  '/documents/:documentId',
  authorize('HEAD_LECTURER'),
  validateZod(documentIdParamsSchema, 'params'),
  documentsController.deleteDocument,
)

export default documents
