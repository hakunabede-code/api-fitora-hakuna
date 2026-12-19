import type { UserType } from '@prisma/client'
import * as activitiesService from './activities.service.js'
import * as weeklyStatsService from './weeklyStats.service.js'
import * as achievementsService from './achievements.service.js'

const PROGRESS_HISTORY_LIMIT = 15

export type ProgressShellPayload = {
  weeklyStats: Awaited<ReturnType<typeof weeklyStatsService.getMyWeeklyStats>>['data']
  historyFirstPage: Awaited<ReturnType<typeof activitiesService.listActivities>>['items']
  achievements: achievementsService.Achievements
}

/**
 * One round-trip for `/progress` — weekly stats + first history page.
 * Chart still loads its own paginated activities when the Progress tab is active.
 */
export async function getProgressShell(
  userId: string,
  userType: UserType,
): Promise<ProgressShellPayload> {
  const [weeklyStatsResult, activitiesResult, achievements] = await Promise.all([
    weeklyStatsService.getMyWeeklyStats(userId, userType),
    activitiesService.listActivities(userId, userType, {
      page: 1,
      limit: PROGRESS_HISTORY_LIMIT,
    }),
    achievementsService.getAchievements(userId),
  ])

  return {
    weeklyStats: weeklyStatsResult.data,
    historyFirstPage: activitiesResult.items,
    achievements,
  }
}
