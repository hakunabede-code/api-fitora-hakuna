import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/public.controller.js'
import { publicFeedQuerySchema, publicPostIdParamsSchema } from '../validations/public.validation.js'

/** No authentication: signed-out Explore and shared post pages. */
const publicRoutes = new Hono<AppEnv>()

publicRoutes.get('/feed', validateZod(publicFeedQuerySchema, 'query'), ctrl.listPublicFeed)
publicRoutes.get('/posts/:id', validateZod(publicPostIdParamsSchema, 'params'), ctrl.getPublicPost)

export default publicRoutes
