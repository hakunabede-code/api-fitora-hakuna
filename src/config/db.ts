import pg from 'pg'

import { PrismaClient } from '@prisma/client'

import { PrismaPg } from '@prisma/adapter-pg'

import { env } from './env.js'

import logger from './logger.js'



const { Pool } = pg



/**
 * Runtime pool URL. Prefer an explicit direct URL when provided (useful for
 * local dev when the pooler port is blocked); fall back to `DATABASE_URL`
 * which is expected to be the Supabase transaction pooler in production.
 */
function runtimeDatabaseUrl(): string {
  const d = env.DATABASE_URL_DIRECT?.trim() ?? ''
  return d.length > 0 ? d : env.DATABASE_URL
}



/** pg v8+ maps sslmode=require → verify-full; strip for relaxed TLS with Supabase on Node. */

function stripSslModeParam(connectionString: string): string {

  const q = connectionString.indexOf('?')

  if (q === -1) return connectionString

  const base = connectionString.slice(0, q)

  const params = new URLSearchParams(connectionString.slice(q + 1))

  params.delete('sslmode')

  const rest = params.toString()

  return rest ? `${base}?${rest}` : base

}



function createPgPool(): pg.Pool {

  const raw = runtimeDatabaseUrl()

  const isSupabase =

    raw.includes('supabase.co') || raw.includes('pooler.supabase.com')

  /**
   * Default pool max. Supabase's transaction pooler on the free tier caps at
   * ~15 connections total across all clients — 10 leaves headroom for
   * migrations and adhoc scripts. Override with `PG_POOL_MAX` per deploy tier.
   */
  const max = env.PG_POOL_MAX ?? 10

  if (!isSupabase) {

    return new Pool({

      connectionString: raw,

      max,

      idleTimeoutMillis: 30_000,

      connectionTimeoutMillis: 5000,

    })

  }

  return new Pool({

    connectionString: stripSslModeParam(raw),

    ssl: { rejectUnauthorized: false },

    max,

    idleTimeoutMillis: 30_000,

    connectionTimeoutMillis: 5000,

  })

}



const globalForDb = globalThis as unknown as {

  pgPool?: pg.Pool

  prisma?: PrismaClient

}



function getPgPool(): pg.Pool {

  if (!globalForDb.pgPool) {

    globalForDb.pgPool = createPgPool()

  }

  return globalForDb.pgPool

}



const prismaLog: Array<'query' | 'warn' | 'error'> = env.PRISMA_LOG_QUERIES

  ? ['query', 'warn', 'error']

  : ['warn', 'error']



function createPrismaClient(): PrismaClient {

  const adapter = new PrismaPg(getPgPool())

  return new PrismaClient({ adapter, log: prismaLog })

}



const prisma = globalForDb.prisma ?? createPrismaClient()

if (process.env.NODE_ENV !== 'production') {

  globalForDb.prisma = prisma

}



export const connectDB = async (): Promise<void> => {

  try {

    await prisma.$connect()

    await prisma.$queryRaw`SELECT 1`

    logger.info({ msg: 'Postgres database connected successfully' })

  } catch (err) {

    logger.error({ msg: 'Postgres connection error', err })

    process.exit(1)

  }

}



export default prisma


