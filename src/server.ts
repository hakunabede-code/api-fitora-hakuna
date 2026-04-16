import 'dotenv/config'
import './config/dns-prefer-ipv4.js'
import { serve } from '@hono/node-server'
import { env } from './config/env.js'
import { startTracing, shutdownTracing } from './config/tracing.js'
import app from './app.js'
import prisma, { connectDB } from './config/db.js'
import { signalShutdown } from './config/shutdownState.js'
import logger from './utils/logger.js'
import { startEmailJobWorker, stopEmailJobWorker } from './workers/emailJobWorker.js'

startTracing()
startEmailJobWorker()

await connectDB()

const server = serve({
  fetch: app.fetch,
  port: env.PORT,
}, (info) => {
  logger.info(`Server is running on port ${info.port}`)
})

let shuttingDown = false

const shutdown = async (signal: string) => {
  if (shuttingDown) return
  shuttingDown = true
  signalShutdown()
  logger.info(`${signal} received — shutting down gracefully`)

  const forceExit = setTimeout(() => {
    logger.warn('Shutdown timeout — forcing exit')
    process.exit(1)
  }, 30_000)

  try {
    stopEmailJobWorker()
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()))
    })
    await shutdownTracing()
    await prisma.$disconnect()
    logger.info('Database disconnected, server closed')
    clearTimeout(forceExit)
    process.exit(0)
  } catch (err) {
    logger.error({ err }, 'Error during shutdown')
    clearTimeout(forceExit)
    process.exit(1)
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
