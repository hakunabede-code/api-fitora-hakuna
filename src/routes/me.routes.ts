import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as meController from '../controllers/me.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import {
  documentIdParamsSchema,
  uploadCategorySchema,
  updateDocumentOriginalNameSchema,
} from '../validations/documentValidation.js'
import {
  nutritionDiaryQuerySchema,
  nutritionHistoryQuerySchema,
  createNutritionDiaryEntryBodySchema,
  nutritionEntryIdParamsSchema,
  updateNutritionDiaryEntryBodySchema,
  patchNutritionDiaryDayBodySchema,
} from '../validations/nutrition-diary.validation.js'
import { handleUpload } from '../middleware/upload.middleware.js'

const me = new Hono<AppEnv>()

me.use('*', authenticate, requireVerifiedEmail)

me.get(
  '/nutrition-diary/history',
  validateZod(nutritionHistoryQuerySchema, 'query'),
  meController.getMyNutritionHistory,
)
me.get('/nutrition-diary', validateZod(nutritionDiaryQuerySchema, 'query'), meController.getMyNutritionDiary)
me.post(
  '/nutrition-diary/entries',
  validateZod(createNutritionDiaryEntryBodySchema, 'body'),
  meController.postMyNutritionDiaryEntry,
)
me.patch(
  '/nutrition-diary/entries/:entryId',
  validateZod(nutritionEntryIdParamsSchema, 'params'),
  validateZod(updateNutritionDiaryEntryBodySchema, 'body'),
  meController.patchMyNutritionDiaryEntry,
)
me.delete(
  '/nutrition-diary/entries/:entryId',
  validateZod(nutritionEntryIdParamsSchema, 'params'),
  meController.deleteMyNutritionDiaryEntry,
)
me.patch(
  '/nutrition-diary/day',
  validateZod(patchNutritionDiaryDayBodySchema, 'body'),
  meController.patchMyNutritionDiaryDay,
)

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
