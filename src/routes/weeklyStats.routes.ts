import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/weeklyStats.controller.js'
import { weeklyStatsQuerySchema, weeklyStatsHistoryQuerySchema } from '../validations/weeklyStats.validation.js'

const weeklyStats = new Hono<AppEnv>()
weeklyStats.use('*', authenticate, requireVerifiedEmail)
weeklyStats.get('/history', validateZod(weeklyStatsHistoryQuerySchema, 'query'), ctrl.getWeeklyStatsHistory)
weeklyStats.get('/', validateZod(weeklyStatsQuerySchema, 'query'), ctrl.getWeeklyStats)
export default weeklyStats
