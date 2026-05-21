import pg from 'pg'

import { PrismaClient } from '@prisma/client'

import { PrismaPg } from '@prisma/adapter-pg'

import { env } from './env.js'

import logger from './logger.js'



const { Pool } = pg



function runtimeDatabaseUrl(): string {

  if (process.env.RENDER === 'true') return env.DATABASE_URL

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

  const defaultMax = process.env.RENDER === 'true' ? 5 : 10

  const max = env.PG_POOL_MAX ?? defaultMax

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


