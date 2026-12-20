import type { NotificationType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { env } from '../config/env.js'

export type NotificationPreferencesDto = {
  reactions: boolean
  leaderboard: boolean
  reminders: boolean
  tips: boolean
  /** Read-only: whether this server can send reminders. The app hides the switch when it cannot. */
  remindersAvailable: boolean
}

type PreferencesPatch = Partial<Omit<NotificationPreferencesDto, 'remindersAvailable'>>

const remindersAvailable = Boolean(env.JOBS_SECRET)

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferencesDto = {
  reactions: true,
  leaderboard: true,
  reminders: false,
  tips: false,
  remindersAvailable,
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
    remindersAvailable,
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
  patch: PreferencesPatch,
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

async function userHasPushSubscription(userId: string): Promise<boolean> {
  const count = await db.pushSubscription.count({ where: { userId } })
  return count > 0
}

/**
 * Whether a web push should be sent for this notification type.
 * In-app inbox is always created regardless of this gate.
 */
export async function isPushNotificationEnabled(
  userId: string,
  type: NotificationType,
): Promise<boolean> {
  const prefs = await getNotificationPreferences(userId)
  switch (type) {
    case 'LIKE':
    case 'COMMENT': {
      if (prefs.reactions) return true
      // Heal legacy rows where Account auto-disabled reactions while push stayed on.
      if (await userHasPushSubscription(userId)) {
        await updateNotificationPreferences(userId, { reactions: true })
        return true
      }
      return false
    }
    case 'LEADERBOARD':
      return prefs.leaderboard
    case 'FOLLOW':
    case 'MESSAGE':
      return true
    default:
      return true
  }
}

/** Turn on reaction push prefs when the user registers browser push. */
export async function enableReactionPushOnSubscribe(userId: string): Promise<void> {
  const prefs = await getNotificationPreferences(userId)
  if (prefs.reactions) return
  await updateNotificationPreferences(userId, { reactions: true })
}
