import * as nutritionDiaryService from './nutrition-diary.service.js'

export type LogFoodShellPayload = {
  diary: Awaited<ReturnType<typeof nutritionDiaryService.getNutritionDiaryForDate>>
}

/** One round-trip for `/log-food` today tab. */
export async function getLogFoodShell(userId: string, date: string): Promise<LogFoodShellPayload> {
  const diary = await nutritionDiaryService.getNutritionDiaryForDate(userId, date)
  return { diary }
}
