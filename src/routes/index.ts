import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import prisma from '../config/db.js'
import { redis } from '../config/redis.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'
import { checkDatabaseConnection, checkRedisConnection } from '../helpers/healthCheck.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { getEnums, getStats } from '../controllers/utility.controller.js'

import auth from './auth.routes.js'
import me from './me.routes.js'
import students from './students.routes.js'
import courses from './courses.routes.js'
import lecturers from './lecturers.routes.js'
import headLecturers from './headLecturers.routes.js'
import documents from './documents.routes.js'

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
api.get('/stats', authenticate, requireVerifiedEmail, authorize('LECTURER', 'HEAD_LECTURER'), getStats)

api.route('/auth', auth)
api.route('/me', me)
api.route('/students', students)
api.route('/courses', courses)
api.route('/lecturers', lecturers)
api.route('/head-lecturers', headLecturers)
api.route('/', documents)

if (env.NODE_ENV === 'development') {
  api.get('/test-error', () => {
    throw new Error('Test internal server error')
  })
}

export default api
