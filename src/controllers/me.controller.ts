import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { AppError } from '../errors/AppError.js'
import * as documentsService from '../services/documents.service.js'
import * as nutritionDiaryService from '../services/nutrition-diary.service.js'
import * as foodEstimateService from '../services/food-estimate.service.js'
import * as bodyWeightService from '../services/body-weight.service.js'
import * as dashboardService from '../services/dashboard.service.js'
import * as chatInboxService from '../services/chat-inbox.service.js'
import * as connectionsShellService from '../services/connections-shell.service.js'
import * as accountShellService from '../services/account-shell.service.js'
import * as progressShellService from '../services/progress-shell.service.js'
import * as notificationsShellService from '../services/notifications-shell.service.js'
import * as logFoodShellService from '../services/log-food-shell.service.js'
import * as savedLikedShellService from '../services/saved-liked-shell.service.js'
import { assertCanAccessDocumentOwner } from '../helpers/resourceAccess.js'

export const getDashboardShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const data = await dashboardService.getDashboardShell(user.userId, user.type)
  return response(c, 200, 'Dashboard shell retrieved successfully', data)
}

export const getChatInboxShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const data = await chatInboxService.getChatInboxShell(user.userId)
  return response(c, 200, 'Chat inbox shell retrieved successfully', data)
}

export const getConnectionsShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const data = await connectionsShellService.getConnectionsShell(user.userId)
  return response(c, 200, 'Connections shell retrieved successfully', data)
}

export const getAccountShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { date } = c.get('validatedQuery') as { date: string }
  const data = await accountShellService.getAccountShell(user.userId, user.type, date)
  return response(c, 200, 'Account shell retrieved successfully', data)
}

export const getProgressShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const data = await progressShellService.getProgressShell(user.userId, user.type)
  return response(c, 200, 'Progress shell retrieved successfully', data)
}

export const getNotificationsShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const data = await notificationsShellService.getNotificationsShell(user.userId)
  return response(c, 200, 'Notifications shell retrieved successfully', data)
}

export const getLogFoodShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { date } = c.get('validatedQuery') as { date: string }
  const data = await logFoodShellService.getLogFoodShell(user.userId, date)
  return response(c, 200, 'Log food shell retrieved successfully', data)
}

export const getSavedLikedShell = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const data = await savedLikedShellService.getSavedLikedShell(user.userId)
  return response(c, 200, 'Saved and liked shell retrieved successfully', data)
}

export const getMyDocuments = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const docs = await documentsService.getDocumentsByUserId(user.userId)
  const serialized = await Promise.all(
    docs.map((d: Parameters<typeof documentsService.serializeDocument>[0]) =>
      documentsService.serializeDocument(d),
    ),
  )
  return response(c, 200, 'Documents retrieved successfully', serialized)
}

export const uploadMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const file = c.get('uploadedFile')
  if (!file) throw new AppError('No file uploaded', 400, 'NO_FILE_400')

  const user = c.get('user')
  const { category } = c.get('validatedBody') as { category: string }

  const doc = await documentsService.createDocument(file, {
    userId: user.userId,
    category,
  })

  return response(c, 201, 'Document uploaded successfully', await documentsService.serializeDocument(doc))
}

export const patchMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const { documentId } = c.get('validatedParams') as { documentId: string }
  const { originalName } = c.get('validatedBody') as { originalName: string }
  const user = c.get('user')

  const doc = await documentsService.updateDocumentOriginalName(
    documentId,
    originalName,
    user.userId,
    user.type,
  )
  return response(c, 200, 'Document updated successfully', await documentsService.serializeDocument(doc))
}

export const deleteMyDocument = async (c: Context<AppEnv>): Promise<Response> => {
  const { documentId } = c.get('validatedParams') as { documentId: string }
  const user = c.get('user')

  const doc = await documentsService.getDocumentById(documentId)
  await assertCanAccessDocumentOwner(user.type, user.userId, doc.userId)

  await documentsService.removeStoredFile(doc)
  await documentsService.softDeleteDocument(documentId)
  return c.body(null, 204)
}

export const getMyNutritionDiary = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { date } = c.get('validatedQuery') as { date: string }
  const data = await nutritionDiaryService.getNutritionDiaryForDate(user.userId, date)
  return response(c, 200, 'Nutrition diary retrieved successfully', data)
}

export const getMyBodyWeightHistory = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { days } = c.get('validatedQuery') as { days: number }
  const data = await bodyWeightService.getBodyWeightHistory(user.userId, days)
  return response(c, 200, 'Body weight history retrieved successfully', data)
}

export const getMyNutritionHistory = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { limit } = c.get('validatedQuery') as { limit: number }
  const data = await nutritionDiaryService.getNutritionDiaryHistorySummaries(user.userId, limit)
  return response(c, 200, 'Nutrition history retrieved successfully', data)
}

export const estimateFood = async (c: Context<AppEnv>): Promise<Response> => {
  const body = c.get('validatedBody') as Parameters<typeof foodEstimateService.estimateFood>[0]
  const estimate = await foodEstimateService.estimateFood(body)
  return response(c, 200, 'OK', estimate)
}

export const postMyNutritionDiaryEntry = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const body = c.get('validatedBody') as Parameters<typeof nutritionDiaryService.createNutritionDiaryEntry>[1]
  const entry = await nutritionDiaryService.createNutritionDiaryEntry(user.userId, body)
  return response(c, 201, 'Food entry logged successfully', entry)
}

export const patchMyNutritionDiaryEntry = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { entryId } = c.get('validatedParams') as { entryId: string }
  const { quantity } = c.get('validatedBody') as { quantity: number }
  const result = await nutritionDiaryService.updateNutritionDiaryEntryQuantity(user.userId, entryId, quantity)
  if (result.deleted) {
    return c.body(null, 204)
  }
  return response(c, 200, 'Entry updated successfully', result.entry)
}

export const deleteMyNutritionDiaryEntry = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { entryId } = c.get('validatedParams') as { entryId: string }
  await nutritionDiaryService.deleteNutritionDiaryEntry(user.userId, entryId)
  return c.body(null, 204)
}

export const patchMyNutritionDiaryDay = async (c: Context<AppEnv>): Promise<Response> => {
  const user = c.get('user')
  const { logDate, waterGlasses } = c.get('validatedBody') as { logDate: string; waterGlasses: number }
  const data = await nutritionDiaryService.patchNutritionDiaryDayWater(user.userId, logDate, waterGlasses)
  return response(c, 200, 'Day updated successfully', data)
}
