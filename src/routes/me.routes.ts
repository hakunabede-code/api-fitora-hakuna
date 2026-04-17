import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as meController from '../controllers/me.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { paginationSchema } from '../validations/shared/paginationSchema.js'
import {
  documentIdParamsSchema,
  uploadCategorySchema,
  updateDocumentOriginalNameSchema,
} from '../validations/documentValidation.js'
import { z } from 'zod'
import { mykadSchema } from '../validations/shared/mykad.validation.js'
import { handleUpload } from '../middleware/upload.middleware.js'

const mykadUpdateSchema = z.object({
  mykadNumber: mykadSchema,
})

const me = new Hono<AppEnv>()

me.use('*', authenticate, requireVerifiedEmail)

me.get('/student', authorize('STUDENT'), meController.getMyStudent)
me.patch('/student', authorize('STUDENT'), validateZod(mykadUpdateSchema, 'body'), meController.updateMyStudent)
me.get('/course', authorize('STUDENT'), meController.getMyCourse)

me.get('/lecturer', authorize('LECTURER'), meController.getMyLecturer)
me.patch('/lecturer', authorize('LECTURER'), validateZod(mykadUpdateSchema, 'body'), meController.updateMyLecturer)
me.get('/students', authorize('LECTURER'), validateZod(paginationSchema, 'query'), meController.getMyStudents)

me.get('/head-lecturer', authorize('HEAD_LECTURER'), meController.getMyHeadLecturer)
me.patch('/head-lecturer', authorize('HEAD_LECTURER'), validateZod(mykadUpdateSchema, 'body'), meController.updateMyHeadLecturer)

me.get('/documents', meController.getMyDocuments)
me.post('/documents', handleUpload(uploadCategorySchema), meController.uploadMyDocument)
me.patch(
  '/documents/:documentId',
  validateZod(documentIdParamsSchema, 'params'),
  validateZod(updateDocumentOriginalNameSchema, 'body'),
  meController.patchMyDocument,
)
me.delete('/documents/:documentId', validateZod(documentIdParamsSchema, 'params'), meController.deleteMyDocument)

export default me
