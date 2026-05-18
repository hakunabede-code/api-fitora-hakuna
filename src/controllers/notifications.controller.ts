import type { Context } from 'hono'
import type { z } from 'zod'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as notificationsService from '../services/notifications.service.js'
import * as notificationPreferencesService from '../services/notification-preferences.service.js'
import {
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
  notificationPreferencesPatchSchema,
} from '../validations/notifications.validation.js'

export async function listNotifications(c: Context<AppEnv>) {
  const user = c.get('user')
  const query = c.get('validatedQuery') as z.infer<typeof listNotificationsQuerySchema>
  const listed = await notificationsService.listNotifications(user.userId, {
    unreadOnly: query.unreadOnly,
    limit: query.limit,
    before: query.before,
  })
  const unreadCount = await notificationsService.countUnreadNotifications(user.userId)
  return response(c, 200, 'Notifications', {
    items: listed.items,
    unreadCount,
    hasMore: listed.hasMore,
    nextCursor: listed.nextCursor,
  })
}

export async function markRead(c: Context<AppEnv>) {
  const user = c.get('user')
  const { id } = c.get('validatedParams') as z.infer<typeof notificationIdParamsSchema>
  const ok = await notificationsService.markNotificationRead(user.userId, id)
  if (!ok) {
    return response(c, 404, 'Notification not found', null, 'NOTIFICATION_NOT_FOUND_404')
  }
  return response(c, 200, 'Marked read', { id })
}

export async function markAllRead(c: Context<AppEnv>) {
  const user = c.get('user')
  const count = await notificationsService.markAllNotificationsRead(user.userId)
  return response(c, 200, 'All marked read', { count })
}

export async function clearAll(c: Context<AppEnv>) {
  const user = c.get('user')
  const count = await notificationsService.clearAllNotifications(user.userId)
  return response(c, 200, 'Notifications cleared', { count })
}

export async function getPreferences(c: Context<AppEnv>) {
  const user = c.get('user')
  const prefs = await notificationPreferencesService.getNotificationPreferences(user.userId)
  return response(c, 200, 'Notification preferences', prefs)
}

export async function patchPreferences(c: Context<AppEnv>) {
  const user = c.get('user')
  const body = c.get('validatedBody') as z.infer<typeof notificationPreferencesPatchSchema>
  const prefs = await notificationPreferencesService.updateNotificationPreferences(
    user.userId,
    body,
  )
  return response(c, 200, 'Notification preferences updated', prefs)
}
