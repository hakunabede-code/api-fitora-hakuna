import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/activities.controller.js'
import {
  createActivityBodySchema,
  updateActivityBodySchema,
  activityIdParamsSchema,
  listActivitiesQuerySchema,
  exploreRoutesQuerySchema,
} from '../validations/activities.validation.js'

const activities = new Hono<AppEnv>()

activities.use('*', authenticate, requireVerifiedEmail)

activities.get('/', validateZod(listActivitiesQuerySchema, 'query'), ctrl.listActivities)
activities.get(
  '/explore-routes',
  validateZod(exploreRoutesQuerySchema, 'query'),
  ctrl.listExploreRoutes,
)
activities.post('/', validateZod(createActivityBodySchema, 'body'), ctrl.createActivity)
activities.get('/:id', validateZod(activityIdParamsSchema, 'params'), ctrl.getActivity)
activities.patch(
  '/:id',
  validateZod(activityIdParamsSchema, 'params'),
  validateZod(updateActivityBodySchema, 'body'),
  ctrl.patchActivity,
)
activities.delete('/:id', validateZod(activityIdParamsSchema, 'params'), ctrl.deleteActivity)

export default activities
