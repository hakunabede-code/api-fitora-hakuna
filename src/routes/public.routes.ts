import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/public.controller.js'
import * as challengesCtrl from '../controllers/challenges.controller.js'
import { getPublicCommunityStats } from '../controllers/impact.controller.js'
import { challengeIdParamsSchema } from '../validations/challenges.validation.js'
import { leaderboardQuerySchema } from '../validations/leaderboard.validation.js'
import { peopleSearchQuerySchema } from '../validations/follows.validation.js'
import {
  publicFeedQuerySchema,
  publicPostIdParamsSchema,
  publicSuggestionsQuerySchema,
} from '../validations/public.validation.js'

/** No authentication: what a guest can browse, and shared post pages. */
const publicRoutes = new Hono<AppEnv>()

publicRoutes.get('/feed', validateZod(publicFeedQuerySchema, 'query'), ctrl.listPublicFeed)
publicRoutes.get('/posts/:id', validateZod(publicPostIdParamsSchema, 'params'), ctrl.getPublicPost)
publicRoutes.get('/leaderboard', validateZod(leaderboardQuerySchema, 'query'), ctrl.getPublicLeaderboard)
publicRoutes.get('/suggestions', validateZod(publicSuggestionsQuerySchema, 'query'), ctrl.listPublicSuggestions)
publicRoutes.get('/search', validateZod(peopleSearchQuerySchema, 'query'), ctrl.searchPublicPeople)
publicRoutes.get('/community-stats', getPublicCommunityStats)
publicRoutes.get('/challenges', challengesCtrl.listPublicChallenges)
publicRoutes.get('/challenges/:id', validateZod(challengeIdParamsSchema, 'params'), challengesCtrl.getPublicChallenge)

export default publicRoutes
