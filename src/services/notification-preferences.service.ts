import type { NotificationType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'

export type NotificationPreferencesDto = {
  reactions: boolean
  leaderboard: boolean
  reminders: boolean
  tips: boolean
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferencesDto = {
  reactions: true,
  leaderboard: true,
  reminders: false,
  tips: false,
}

function rowToDto(row: {
  notifyReactions: boolean
  notifyLeaderboard: boolean
  notifyReminders: boolean
  notifyTorabotTips: boolean
}): NotificationPreferencesDto {
  return {
    reactions: row.notifyReactions,
    leaderboard: row.notifyLeaderboard,
    reminders: row.notifyReminders,
    tips: row.notifyTorabotTips,
  }
}

export async function getNotificationPreferences(
  userId: string,
): Promise<NotificationPreferencesDto> {
  const row = await db.userNotificationPreference.findUnique({ where: { userId } })
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFERENCES }
  return rowToDto(row)
}

export async function updateNotificationPreferences(
  userId: string,
  patch: Partial<NotificationPreferencesDto>,
): Promise<NotificationPreferencesDto> {
  const data: {
    notifyReactions?: boolean
    notifyLeaderboard?: boolean
    notifyReminders?: boolean
    notifyTorabotTips?: boolean
  } = {}
  if (patch.reactions !== undefined) data.notifyReactions = patch.reactions
  if (patch.leaderboard !== undefined) data.notifyLeaderboard = patch.leaderboard
  if (patch.reminders !== undefined) data.notifyReminders = patch.reminders
  if (patch.tips !== undefined) data.notifyTorabotTips = patch.tips

  const row = await db.userNotificationPreference.upsert({
    where: { userId },
    create: {
      userId,
      notifyReactions: patch.reactions ?? DEFAULT_NOTIFICATION_PREFERENCES.reactions,
      notifyLeaderboard: patch.leaderboard ?? DEFAULT_NOTIFICATION_PREFERENCES.leaderboard,
      notifyReminders: patch.reminders ?? DEFAULT_NOTIFICATION_PREFERENCES.reminders,
      notifyTorabotTips: patch.tips ?? DEFAULT_NOTIFICATION_PREFERENCES.tips,
    },
    update: data,
  })
  return rowToDto(row)
}

/** Whether a web push should be sent for this notification type. In-app inbox is always created. */
export async function isPushNotificationEnabled(
  userId: string,
  type: NotificationType,
): Promise<boolean> {
  const prefs = await getNotificationPreferences(userId)
  switch (type) {
    case 'LIKE':
    case 'COMMENT':
      return prefs.reactions
    case 'LEADERBOARD':
      return prefs.leaderboard
    case 'FOLLOW':
    case 'MESSAGE':
      return true
    default:
      return true
  }
}
