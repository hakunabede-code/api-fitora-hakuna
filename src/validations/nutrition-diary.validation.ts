import { z } from 'zod'

const logDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'logDate must be YYYY-MM-DD')

const mealSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack'])

export const nutritionDiaryQuerySchema = z.object({
  date: logDateSchema,
})

export const nutritionHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(90).optional().default(60),
})

export const createNutritionDiaryEntryBodySchema = z.object({
  logDate: logDateSchema,
  meal: mealSchema,
  name: z.string().trim().min(1).max(100),
  servingLabel: z.string().trim().max(50).optional(),
  kcal: z.number().int().min(0).max(9999),
  protein: z.number().int().min(0).max(999).optional().default(0),
  carbs: z.number().int().min(0).max(999).optional().default(0),
  fat: z.number().int().min(0).max(999).optional().default(0),
  quantity: z.number().int().min(1).max(999).optional().default(1),
})

export const foodEstimateBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  servingLabel: z.string().trim().max(50).optional(),
  /** The language of the serving that comes back. */
  locale: z.enum(['en', 'ms']).optional(),
})

export const nutritionEntryIdParamsSchema = z.object({
  entryId: z.string().min(1),
})

export const updateNutritionDiaryEntryBodySchema = z.object({
  quantity: z.number().int().min(0).max(999),
})

export const patchNutritionDiaryDayBodySchema = z.object({
  logDate: logDateSchema,
  waterGlasses: z.number().int().min(0).max(24),
})
