import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { compress } from 'hono/compress'
import { secureHeaders } from 'hono/secure-headers'
import { serveStatic } from '@hono/node-server/serve-static'
import type { AppEnv } from './types/context.js'
import { requestId } from './middleware/requestId.middleware.js'
import { httpLogger } from './middleware/httpLogger.middleware.js'
import { apiRateLimit } from './middleware/rateLimit.middleware.js'
import { requestBodyLimit } from './middleware/bodyLimit.middleware.js'
import { idempotency } from './middleware/idempotency.middleware.js'
import { errorHandler } from './middleware/errorHandler.middleware.js'
import { env } from './config/env.js'
import { allowedFrontendOrigins } from './helpers/frontendOrigin.js'
import { isShuttingDown } from './config/shutdownState.js'
import logger from './config/logger.js'
import api from './routes/index.js'

const app = new Hono<AppEnv>()

app.onError(errorHandler)

/** Always apply `hono/secure-headers` — stricter CSP/HSTS in prod; relaxed in dev when Swagger is on. */
const useLooseSecurityHeaders =
  env.NODE_ENV === 'development' || env.API_DOCS_ENABLED

app.use('*', requestId)
app.use('*', async (c, next) => {
  if (isShuttingDown()) {
    return c.json(
      { success: false, message: 'Server shutting down' },
      503,
    )
  }
  return next()
})
if (useLooseSecurityHeaders) {
  app.use('*', secureHeaders())
} else {
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'"],
        frameSrc: ["'none'"],
      },
      strictTransportSecurity: 'max-age=31536000; includeSubDomains',
      xContentTypeOptions: 'nosniff',
      xFrameOptions: 'DENY',
      referrerPolicy: 'strict-origin-when-cross-origin',
      permissionsPolicy: {
        camera: [],
        microphone: [],
        geolocation: [],
      },
    }),
  )
}
app.use('*', compress({ threshold: 1024 }))
app.use('*', httpLogger)

const parsedOrigins = allowedFrontendOrigins()
const corsOrigins =
  parsedOrigins.length > 0 ? parsedOrigins : ['http://localhost:3000', 'http://localhost:5173']

logger.info({ corsOrigins }, 'CORS allow-list resolved from FRONTEND_URL')

app.use('*', cors({
  origin: corsOrigins,
  credentials: true,
  /** Cache browser CORS preflight (OPTIONS); cuts duplicate round-trips on repeat cross-origin API calls. */
  maxAge: 86_400,
}))

app.use('/api/v1/*', apiRateLimit)
app.use('/api/v1/*', requestBodyLimit)
app.use('/api/v1/*', idempotency)
app.route('/api/v1', api)

app.get('/', (c) =>
  c.json({
    success: true,
    message: `${env.APP_NAME}`,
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
