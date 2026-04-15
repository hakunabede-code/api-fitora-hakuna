import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { serveStatic } from '@hono/node-server/serve-static'
import type { AppEnv } from './types/context.js'
import { requestId } from './middleware/requestId.middleware.js'
import { httpLogger } from './middleware/httpLogger.middleware.js'
import { apiRateLimit } from './middleware/rateLimit.middleware.js'
import { errorHandler } from './middleware/errorHandler.middleware.js'
import { env } from './config/env.js'
import api from './routes/index.js'

const app = new Hono<AppEnv>()

app.onError(errorHandler)

app.use('*', requestId)
app.use('*', secureHeaders())
app.use('*', httpLogger)

const corsOrigins = env.FRONTEND_URL
  ? env.FRONTEND_URL.split(',').map((o) => o.trim()).filter(Boolean)
  : ['http://localhost:3000', 'http://localhost:5173']

app.use('*', cors({
  origin: corsOrigins,
  credentials: true,
}))

app.use('/api/v1/*', apiRateLimit)
app.route('/api/v1', api)

app.get('/', (c) =>
  c.json({
    success: true,
    message: `${env.APP_NAME} API`,
    version: env.API_VERSION,
    apiBase: '/api/v1',
  }),
)

app.on('HEAD', '/', (c) => c.body(null, 200))
app.get('/favicon.ico', (c) => c.body(null, 204))

app.use('/public/*', serveStatic({ root: './' }))

app.notFound((c) => {
  return c.json({
    statusCode: 404,
    success: false,
    message: 'Resource not found',
    errorCode: 'RESOURCE_NOT_FOUND_404',
    timestamp: new Date().toISOString(),
    errors: [],
  }, 404)
})

export default app
