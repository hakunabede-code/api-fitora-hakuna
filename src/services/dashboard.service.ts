import type { UserType } from '@prisma/client'
import * as activitiesService from './activities.service.js'
import * as leaderboardService from './leaderboard.service.js'
import * as nutritionDiaryService from './nutrition-diary.service.js'
import * as notificationsService from './notifications.service.js'
import * as postsService from './posts.service.js'
import * as weeklyStatsService from './weeklyStats.service.js'

const RECENT_ACTIVITIES_LIMIT = 3
const LEADERBOARD_LIMIT = 5
const FEED_PREVIEW_LIMIT = 3
const NUTRITION_HISTORY_LIMIT = 21

export type DashboardShellPayload = {
  weeklyStats: Awaited<ReturnType<typeof weeklyStatsService.getMyWeeklyStats>>['data']
  recentActivities: Awaited<ReturnType<typeof activitiesService.listActivities>>['items']
  leaderboard: Awaited<ReturnType<typeof leaderboardService.getLeaderboard>>['data']
  feedPreview: Awaited<ReturnType<typeof postsService.listPosts>>['items']
  nutritionHistory: Awaited<ReturnType<typeof nutritionDiaryService.getNutritionDiaryHistorySummaries>>
  notificationsUnreadCount: number
}

/** One round-trip for the home dashboard — parallelizes existing service calls server-side. */
export async function getDashboardShell(
  userId: string,
  userType: UserType,
): Promise<DashboardShellPayload> {
  const [
    weeklyStatsResult,
    activitiesResult,
    leaderboardResult,
    feedResult,
    nutritionHistory,
    notificationsUnreadCount,
  ] = await Promise.all([
      weeklyStatsService.getMyWeeklyStats(userId, userType),
      activitiesService.listActivities(userId, userType, {
        page: 1,
        limit: RECENT_ACTIVITIES_LIMIT,
      }),
      leaderboardService.getLeaderboard('week', 'distance', LEADERBOARD_LIMIT, userId, userType),
      postsService.listPosts(
        { page: 1, limit: FEED_PREVIEW_LIMIT, feed: 'all' },
        userId,
      ),
      nutritionDiaryService.getNutritionDiaryHistorySummaries(userId, NUTRITION_HISTORY_LIMIT),
      notificationsService.countUnreadNotifications(userId),
    ])

  return {
    weeklyStats: weeklyStatsResult.data,
    recentActivities: activitiesResult.items,
    leaderboard: leaderboardResult.data,
    feedPreview: feedResult.items,
    nutritionHistory,
    notificationsUnreadCount,
  }
}
