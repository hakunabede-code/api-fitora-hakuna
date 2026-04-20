import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/leaderboard.controller.js'
import { leaderboardQuerySchema } from '../validations/leaderboard.validation.js'

const leaderboard = new Hono<AppEnv>()
leaderboard.use('*', authenticate, requireVerifiedEmail)
leaderboard.get('/', validateZod(leaderboardQuerySchema, 'query'), ctrl.getLeaderboard)
export default leaderboard
