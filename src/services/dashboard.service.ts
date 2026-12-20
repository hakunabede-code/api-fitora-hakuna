import type { UserType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import * as activitiesService from './activities.service.js'
import * as leaderboardService from './leaderboard.service.js'
import * as nutritionDiaryService from './nutrition-diary.service.js'
import * as notificationsService from './notifications.service.js'
import * as weeklyStatsService from './weeklyStats.service.js'

const RECENT_ACTIVITIES_LIMIT = 3
const LEADERBOARD_LIMIT = 5
/** Enough to cover the viewer's whole local week from any timezone. */
const WEEK_DAYS_LOOKBACK_MS = 8 * 24 * 60 * 60 * 1000
/** Progress sums this week's food; 8 days covers the week from any timezone. */
const NUTRITION_HISTORY_LIMIT = 8

export type DashboardShellPayload = {
  weeklyStats: Awaited<ReturnType<typeof weeklyStatsService.getMyWeeklyStats>>['data']
  recentActivities: Awaited<ReturnType<typeof activitiesService.listActivities>>['items']
  leaderboard: Awaited<ReturnType<typeof leaderboardService.getLeaderboard>>['data']
  /** Always empty. Kept so app versions from before November 2026 do not break; remove later. */
  feedPreview: never[]
  nutritionHistory: Awaited<ReturnType<typeof nutritionDiaryService.getNutritionDiaryHistorySummaries>>
  notificationsUnreadCount: number
  /** Weekly targets for the goal ring; all null until the user sets them. */
  goal: {
    weeklyDistanceKm: number | null
    weeklyActivitiesGoal: number | null
    dailyCalorieGoal: number | null
    dailyWaterGlassesGoal: number | null
  }
  /** Start time + type of every activity in the last 8 days — the client buckets them into its local week. */
  weekActivityDays: { startedAt: Date; type: string; distance: number }[]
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
    nutritionHistory,
    notificationsUnreadCount,
    goal,
    weekActivityDays,
  ] = await Promise.all([
      weeklyStatsService.getMyWeeklyStats(userId, userType),
      activitiesService.listActivities(userId, userType, {
        page: 1,
        limit: RECENT_ACTIVITIES_LIMIT,
      }),
      leaderboardService.getLeaderboard('week', 'distance', LEADERBOARD_LIMIT, userId, userType),
      nutritionDiaryService.getNutritionDiaryHistorySummaries(userId, NUTRITION_HISTORY_LIMIT),
      notificationsService.countUnreadNotifications(userId),
      db.userGoal.findUnique({
        where: { userId },
        select: { weeklyDistanceKm: true, weeklyActivitiesGoal: true, dailyCalorieGoal: true, dailyWaterGlassesGoal: true },
      }),
      db.activity.findMany({
        where: { userId, startedAt: { gte: new Date(Date.now() - WEEK_DAYS_LOOKBACK_MS) } },
        orderBy: { startedAt: 'asc' },
        select: { startedAt: true, type: true, distance: true },
        take: 100,
      }),
    ])

  return {
    weeklyStats: weeklyStatsResult.data,
    recentActivities: activitiesResult.items,
    leaderboard: leaderboardResult.data,
    feedPreview: [],
    nutritionHistory,
    notificationsUnreadCount,
    goal: goal ?? { weeklyDistanceKm: null, weeklyActivitiesGoal: null, dailyCalorieGoal: null, dailyWaterGlassesGoal: null },
    weekActivityDays,
  }
}
