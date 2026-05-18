import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import {
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
  notificationPreferencesPatchSchema,
} from '../validations/notifications.validation.js'
import * as ctrl from '../controllers/notifications.controller.js'

const notifications = new Hono<AppEnv>()

notifications.use('*', authenticate, requireVerifiedEmail)

notifications.get('/preferences', ctrl.getPreferences)
notifications.patch(
  '/preferences',
  validateZod(notificationPreferencesPatchSchema, 'body'),
  ctrl.patchPreferences,
)
notifications.get('/', validateZod(listNotificationsQuerySchema, 'query'), ctrl.listNotifications)
notifications.patch('/read-all', ctrl.markAllRead)
notifications.delete('/', ctrl.clearAll)
notifications.patch(
  '/:id/read',
  validateZod(notificationIdParamsSchema, 'params'),
  ctrl.markRead,
)

export default notifications
