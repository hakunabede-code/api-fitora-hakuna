import dns from 'node:dns'
import { serve } from '@hono/node-server'
import { env } from './config/env.js'
import app from './app.js'
import prisma, { connectDB } from './config/db.js'
import logger from './utils/logger.js'

// Render often fails with ENETUNREACH when Supabase resolves to IPv6 first — prefer IPv4.
dns.setDefaultResultOrder('ipv4first')

await connectDB()

const server = serve({
  fetch: app.fetch,
  port: env.PORT,
}, (info) => {
  logger.info(`Server is running on port ${info.port}`)
})

const shutdown = async (signal: string) => {
  logger.info(`${signal} received — shutting down gracefully`)
  server.close(async () => {
    await prisma.$disconnect()
    logger.info('Database disconnected, server closed')
    process.exit(0)
  })
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
