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
  foodEstimateBodySchema,
  nutritionEntryIdParamsSchema,
  updateNutritionDiaryEntryBodySchema,
  patchNutritionDiaryDayBodySchema,
} from '../validations/nutrition-diary.validation.js'
import { foodEstimateRateLimit } from '../middleware/rateLimit.middleware.js'
import { handleUpload } from '../middleware/upload.middleware.js'
import { accountShellQuerySchema } from '../validations/me-shell.validation.js'
import { bodyWeightHistoryQuerySchema } from '../validations/body-weight.validation.js'
import { proInterestBodySchema } from '../validations/pro-interest.validation.js'
import * as impactController from '../controllers/impact.controller.js'

const me = new Hono<AppEnv>()

me.use('*', authenticate, requireVerifiedEmail)

me.get('/dashboard', meController.getDashboardShell)
me.get('/chat-inbox', meController.getChatInboxShell)
me.get('/connections-shell', meController.getConnectionsShell)
me.get(
  '/account-shell',
  validateZod(accountShellQuerySchema, 'query'),
  meController.getAccountShell,
)
me.get('/saved-liked-shell', meController.getSavedLikedShell)
me.get('/progress-shell', meController.getProgressShell)
me.get('/notifications-shell', meController.getNotificationsShell)
me.get(
  '/log-food-shell',
  validateZod(nutritionDiaryQuerySchema, 'query'),
  meController.getLogFoodShell,
)

me.get(
  '/nutrition-diary/history',
  validateZod(nutritionHistoryQuerySchema, 'query'),
  meController.getMyNutritionHistory,
)
me.get('/nutrition-diary', validateZod(nutritionDiaryQuerySchema, 'query'), meController.getMyNutritionDiary)
/** Calories and macros for a food by name, from Gemini. Saves nothing: the app fills in its form. */
me.post(
  '/nutrition-diary/estimate',
  foodEstimateRateLimit,
  validateZod(foodEstimateBodySchema, 'body'),
  meController.estimateFood,
)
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

me.get('/body-weight', validateZod(bodyWeightHistoryQuerySchema, 'query'), meController.getMyBodyWeightHistory)

me.get('/pro-interest', impactController.getMyProInterest)
me.post('/pro-interest', validateZod(proInterestBodySchema, 'body'), impactController.registerMyProInterest)
me.delete('/pro-interest', impactController.withdrawMyProInterest)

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
