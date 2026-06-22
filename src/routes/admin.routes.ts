import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import {
  getAdminDashboard,
  listAdminUsers,
  patchAdminUser,
} from '../controllers/admin.controller.js'
import {
  adminUpdateUserBodySchema,
  adminUserIdParamsSchema,
  adminUsersQuerySchema,
} from '../validations/admin.validation.js'

const admin = new Hono<AppEnv>()

admin.use('*', authenticate, requireVerifiedEmail, authorize('ADMIN', 'SUPER_ADMIN'))

admin.get('/dashboard', getAdminDashboard)
admin.get('/users', validateZod(adminUsersQuerySchema, 'query'), listAdminUsers)
admin.patch(
  '/users/:userId',
  validateZod(adminUserIdParamsSchema, 'params'),
  validateZod(adminUpdateUserBodySchema, 'body'),
  patchAdminUser,
)

export default admin
