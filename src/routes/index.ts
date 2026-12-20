import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import prisma from '../config/db.js'
import { redis } from '../config/redis.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'
import { checkDatabaseConnection, checkRedisConnection } from '../helpers/healthCheck.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { getEnums, getStats } from '../controllers/utility.controller.js'
import { getInvitePreview } from '../controllers/messages.controller.js'
import { invitePreviewTokenParamsSchema } from '../validations/messages.validation.js'

import auth from './auth.routes.js'
import me from './me.routes.js'
import activities from './activities.routes.js'
import posts from './posts.routes.js'
import weeklyStats from './weeklyStats.routes.js'
import messages from './messages.routes.js'
import torabot from './torabot.routes.js'
import leaderboard from './leaderboard.routes.js'
import follows from './follows.routes.js'
import push from './push.routes.js'
import notifications from './notifications.routes.js'
import trainer from './trainer.routes.js'
import trainers from './trainers.routes.js'
import admin from './admin.routes.js'
import publicRoutes from './public.routes.js'
import challenges from './challenges.routes.js'
import meetups from './meetups.routes.js'
import jobs from './jobs.routes.js'

const api = new Hono<AppEnv>()

api.get('/', (c) => {
  return c.json({
    message: `SUCCESS - Welcome to ${env.APP_NAME}`,
    version: env.API_VERSION,
    apiVersion: 'v1',
    timestamp: new Date().toISOString(),
  })
})

api.get('/health', async (c) => {
  const [db, cache] = await Promise.allSettled([
    checkDatabaseConnection(prisma),
    checkRedisConnection(redis),
  ])
  const database = db.status === 'fulfilled' && db.value === 'connected' ? 'connected' : 'disconnected'
  const redisStatus =
    cache.status === 'fulfilled' && cache.value === 'connected' ? 'connected' : 'disconnected'
  const healthy = database === 'connected' && redisStatus === 'connected'

  const body = {
    status: healthy ? 'ok' : 'degraded',
    database,
    cache: redisStatus,
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
  }

  if (!healthy) {
    logger.warn({ body }, 'Health check degraded')
  }

  return c.json(body, healthy ? 200 : 503)
})

api.get('/enums', authenticate, getEnums)
api.get('/stats', authenticate, requireVerifiedEmail, authorize('ADMIN', 'SUPER_ADMIN'), getStats)

api.get(
  '/messages/rooms/invite-preview/:token',
  validateZod(invitePreviewTokenParamsSchema, 'params'),
  getInvitePreview,
)

api.route('/auth', auth)
api.route('/me', me)
api.route('/activities', activities)
api.route('/posts', posts)
api.route('/weekly-stats', weeklyStats)
api.route('/messages', messages)
api.route('/torabot', torabot)
api.route('/leaderboard', leaderboard)
api.route('/follows', follows)
api.route('/push', push)
api.route('/notifications', notifications)
api.route('/trainer', trainer)
api.route('/trainers', trainers)
api.route('/admin', admin)
api.route('/public', publicRoutes)
api.route('/challenges', challenges)
api.route('/meetups', meetups)
api.route('/jobs', jobs)

if (env.NODE_ENV === 'development') {
  api.get('/test-error', () => {
    throw new Error('Test internal server error')
  })
}

export default api
