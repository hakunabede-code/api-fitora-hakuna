import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import {
  deleteAdminUser,
  createAdminAccount,
  deleteAdminPost,
  dismissAdminReports,
  dismissAdminUserReports,
  getAdminDashboard,
  listAdminActivityLog,
  listAdminPosts,
  listAdminReports,
  listAdminUserReports,
  listAdminTrainers,
  listAdminUsers,
  patchAdminPost,
  patchAdminPostFeatured,
  patchAdminPostHidden,
  resetAdminUserMfa,
  patchAdminTrainerStatus,
  patchAdminUser,
  sendAdminPasswordReset,
} from '../controllers/admin.controller.js'
import {
  adminActivityLogQuerySchema,
  adminCreateAccountBodySchema,
  adminEditPostBodySchema,
  adminPostFeaturedBodySchema,
  adminPostHiddenBodySchema,
  adminPostIdParamsSchema,
  adminPostsQuerySchema,
  adminReportsQuerySchema,
  adminTrainersQuerySchema,
  adminTrainerStatusBodySchema,
  adminUpdateUserBodySchema,
  adminUserIdParamsSchema,
  adminUsersQuerySchema,
} from '../validations/admin.validation.js'
import {
  createAdminChallenge,
  listAdminChallenges,
  patchAdminChallenge,
} from '../controllers/challenges.controller.js'
import { getAdminImpact } from '../controllers/impact.controller.js'
import { cancelAdminMeetup, listAdminMeetups } from '../controllers/meetups.controller.js'
import { meetupIdParamsSchema } from '../validations/meetups.validation.js'
import {
  challengeIdParamsSchema,
  createChallengeBodySchema,
  updateChallengeBodySchema,
} from '../validations/challenges.validation.js'

const admin = new Hono<AppEnv>()

admin.use('*', authenticate, requireVerifiedEmail, authorize('ADMIN', 'SUPER_ADMIN'))

admin.get('/dashboard', getAdminDashboard)
admin.get('/impact', getAdminImpact)
admin.get('/meetups', listAdminMeetups)
admin.delete('/meetups/:id', validateZod(meetupIdParamsSchema, 'params'), cancelAdminMeetup)
admin.get('/challenges', listAdminChallenges)
admin.post('/challenges', validateZod(createChallengeBodySchema, 'body'), createAdminChallenge)
admin.patch(
  '/challenges/:id',
  validateZod(challengeIdParamsSchema, 'params'),
  validateZod(updateChallengeBodySchema, 'body'),
  patchAdminChallenge,
)
admin.get('/reports', validateZod(adminReportsQuerySchema, 'query'), listAdminReports)
admin.delete('/posts/:postId/reports', validateZod(adminPostIdParamsSchema, 'params'), dismissAdminReports)
admin.get('/reports/users', validateZod(adminReportsQuerySchema, 'query'), listAdminUserReports)
admin.delete('/users/:userId/reports', validateZod(adminUserIdParamsSchema, 'params'), dismissAdminUserReports)
admin.get('/trainers', validateZod(adminTrainersQuerySchema, 'query'), listAdminTrainers)
admin.patch(
  '/trainers/:userId/status',
  validateZod(adminUserIdParamsSchema, 'params'),
  validateZod(adminTrainerStatusBodySchema, 'body'),
  patchAdminTrainerStatus,
)
admin.get('/activity-log', authorize('SUPER_ADMIN'), validateZod(adminActivityLogQuerySchema, 'query'), listAdminActivityLog)
admin.post(
  '/users/:userId/password-reset',
  validateZod(adminUserIdParamsSchema, 'params'),
  sendAdminPasswordReset,
)
admin.post(
  '/users/:userId/reset-mfa',
  authorize('SUPER_ADMIN'),
  validateZod(adminUserIdParamsSchema, 'params'),
  resetAdminUserMfa,
)
admin.patch(
  '/posts/:postId/hidden',
  validateZod(adminPostIdParamsSchema, 'params'),
  validateZod(adminPostHiddenBodySchema, 'body'),
  patchAdminPostHidden,
)
admin.get('/posts', validateZod(adminPostsQuerySchema, 'query'), listAdminPosts)
admin.patch(
  '/posts/:postId',
  authorize('SUPER_ADMIN'),
  validateZod(adminPostIdParamsSchema, 'params'),
  validateZod(adminEditPostBodySchema, 'body'),
  patchAdminPost,
)
admin.delete('/posts/:postId', authorize('SUPER_ADMIN'), validateZod(adminPostIdParamsSchema, 'params'), deleteAdminPost)
admin.post('/users', authorize('SUPER_ADMIN'), validateZod(adminCreateAccountBodySchema, 'body'), createAdminAccount)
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
