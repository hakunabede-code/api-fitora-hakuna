import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { optionalAuthenticate } from '../middleware/optionalAuth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/follows.controller.js'
import {
  followTargetParamsSchema,
  followListParamsSchema,
  followSuggestionsQuerySchema,
  followListQuerySchema,
  peopleSearchQuerySchema,
  publicProfileParamsSchema,
  followStatusParamsSchema,
  reportUserBodySchema,
} from '../validations/follows.validation.js'

const follows = new Hono<AppEnv>()

follows.get('/public/:username', validateZod(publicProfileParamsSchema, 'params'), ctrl.getPublicProfile)
follows.get(
  '/public/:username/shell',
  optionalAuthenticate,
  validateZod(publicProfileParamsSchema, 'params'),
  ctrl.getPublicProfileShell,
)
follows.get(
  '/public/:username/posts',
  validateZod(publicProfileParamsSchema, 'params'),
  validateZod(followListQuerySchema, 'query'),
  ctrl.listPublicPosts,
)
follows.get(
  '/public/:username/trainer-reviews',
  validateZod(publicProfileParamsSchema, 'params'),
  validateZod(followListQuerySchema, 'query'),
  ctrl.listPublicTrainerReviews,
)

follows.use('*', authenticate, requireVerifiedEmail)

follows.get(
  '/public/:username/posts/viewer',
  validateZod(publicProfileParamsSchema, 'params'),
  validateZod(followListQuerySchema, 'query'),
  ctrl.listPublicPostsForViewer,
)

follows.get('/search', validateZod(peopleSearchQuerySchema, 'query'), ctrl.searchPeople)
follows.get(
  '/suggestions',
  validateZod(followSuggestionsQuerySchema, 'query'),
  ctrl.getSuggestions,
)
follows.get(
  '/explore-people',
  validateZod(followListQuerySchema, 'query'),
  ctrl.listExplorePeople,
)
follows.get(
  '/counts/:userId',
  validateZod(followListParamsSchema, 'params'),
  ctrl.getFollowCounts,
)
follows.get(
  '/followers/:userId',
  validateZod(followListParamsSchema, 'params'),
  validateZod(followListQuerySchema, 'query'),
  ctrl.listFollowers,
)
follows.get(
  '/following/:userId',
  validateZod(followListParamsSchema, 'params'),
  validateZod(followListQuerySchema, 'query'),
  ctrl.listFollowing,
)
follows.post('/:targetUserId', validateZod(followTargetParamsSchema, 'params'), ctrl.followUser)
follows.delete('/:targetUserId', validateZod(followTargetParamsSchema, 'params'), ctrl.unfollowUser)
follows.post(
  '/:targetUserId/report',
  validateZod(followTargetParamsSchema, 'params'),
  validateZod(reportUserBodySchema, 'body'),
  ctrl.reportUser,
)
follows.get(
  '/is-following/:userId',
  validateZod(followStatusParamsSchema, 'params'),
  ctrl.getFollowingStatus,
)
follows.get(
  '/mutual-friend/:userId',
  validateZod(followStatusParamsSchema, 'params'),
  ctrl.getMutualFriendStatus,
)

export default follows
