import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import {
  deleteAdminUser,
  createAdminAccount,
  deleteAdminPost,
  getAdminDashboard,
  listAdminPosts,
  listAdminUsers,
  patchAdminPost,
  patchAdminPostFeatured,
  patchAdminUser,
} from '../controllers/admin.controller.js'
import {
  adminCreateAccountBodySchema,
  adminEditPostBodySchema,
  adminPostFeaturedBodySchema,
  adminPostIdParamsSchema,
  adminPostsQuerySchema,
  adminUpdateUserBodySchema,
  adminUserIdParamsSchema,
  adminUsersQuerySchema,
} from '../validations/admin.validation.js'

const admin = new Hono<AppEnv>()

admin.use('*', authenticate, requireVerifiedEmail, authorize('ADMIN', 'SUPER_ADMIN'))

admin.get('/dashboard', getAdminDashboard)
admin.get('/posts', validateZod(adminPostsQuerySchema, 'query'), listAdminPosts)
admin.patch(
  '/posts/:postId',
  validateZod(adminPostIdParamsSchema, 'params'),
  validateZod(adminEditPostBodySchema, 'body'),
  patchAdminPost,
)
admin.delete('/posts/:postId', validateZod(adminPostIdParamsSchema, 'params'), deleteAdminPost)
admin.post('/users', validateZod(adminCreateAccountBodySchema, 'body'), createAdminAccount)
admin.patch(
  '/posts/:postId/featured',
  validateZod(adminPostIdParamsSchema, 'params'),
  validateZod(adminPostFeaturedBodySchema, 'body'),
  patchAdminPostFeatured,
)
admin.get('/users', validateZod(adminUsersQuerySchema, 'query'), listAdminUsers)
admin.patch(
  '/users/:userId',
  validateZod(adminUserIdParamsSchema, 'params'),
  validateZod(adminUpdateUserBodySchema, 'body'),
  patchAdminUser,
)

/**
 * Deletion is super-admin only. `authorize('SUPER_ADMIN')` stacks on top of the
 * router-wide `authorize('ADMIN', 'SUPER_ADMIN')` above, so a plain ADMIN is
 * rejected with 403 before the handler runs. The service re-checks the role
 * rather than trusting this line.
 */
admin.delete(
  '/users/:userId',
  authorize('SUPER_ADMIN'),
  validateZod(adminUserIdParamsSchema, 'params'),
  deleteAdminUser,
)

export default admin
