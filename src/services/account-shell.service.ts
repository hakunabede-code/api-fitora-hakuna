import type { UserType } from '@prisma/client'
import * as activitiesService from './activities.service.js'
import * as followsService from './follows.service.js'
import * as notificationPreferencesService from './notification-preferences.service.js'
import * as nutritionDiaryService from './nutrition-diary.service.js'

const TODAY_ACTIVITIES_LIMIT = 20

export type AccountShellPayload = {
  followCounts: Awaited<ReturnType<typeof followsService.getFollowCounts>>
  nutritionToday: Awaited<ReturnType<typeof nutritionDiaryService.getNutritionDiaryForDate>>
  notificationPreferences: Awaited<
    ReturnType<typeof notificationPreferencesService.getNotificationPreferences>
  >
  todayActivities: Awaited<ReturnType<typeof activitiesService.listActivities>>['items']
}

/** One round-trip for `/account` widgets — keeps `GET /auth/me` separate for profile/goals. */
export async function getAccountShell(
  userId: string,
  userType: UserType,
  logDate: string,
): Promise<AccountShellPayload> {
  const [followCounts, nutritionToday, notificationPreferences, activitiesResult] =
    await Promise.all([
      followsService.getFollowCounts(userId),
      nutritionDiaryService.getNutritionDiaryForDate(userId, logDate),
      notificationPreferencesService.getNotificationPreferences(userId),
      activitiesService.listActivities(userId, userType, {
        page: 1,
        limit: TODAY_ACTIVITIES_LIMIT,
      }),
    ])

  return {
    followCounts,
    nutritionToday,
    notificationPreferences,
    todayActivities: activitiesResult.items,
  }
}
