import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import prisma from '../config/db.js'
import { env } from '../config/env.js'
import logger from '../utils/logger.js'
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
  try {
    await prisma.$queryRaw`SELECT 1`
    return c.json({ status: 'Ok', database: 'connected', timestamp: new Date().toISOString() })
  } catch (err) {
    logger.error({ message: 'Health check failed', err })
    return c.json({ status: 'ERROR', database: 'disconnected', timestamp: new Date().toISOString() }, 500)
  }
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
