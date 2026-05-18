import * as notificationsService from './notifications.service.js'

const NOTIFICATIONS_LIST_LIMIT = 20

export type NotificationsShellPayload = {
  items: Awaited<ReturnType<typeof notificationsService.listNotifications>>['items']
  hasMore: boolean
  nextCursor: string | null
  unreadCount: number
}

/** One round-trip for `/notifications` — inbox list + unread badge count. */
export async function getNotificationsShell(userId: string): Promise<NotificationsShellPayload> {
  const [listed, unreadCount] = await Promise.all([
    notificationsService.listNotifications(userId, {
      limit: NOTIFICATIONS_LIST_LIMIT,
    }),
    notificationsService.countUnreadNotifications(userId),
  ])
  return {
    items: listed.items,
    hasMore: listed.hasMore,
    nextCursor: listed.nextCursor,
    unreadCount,
  }
}
