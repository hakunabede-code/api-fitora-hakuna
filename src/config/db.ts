import pg from 'pg'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { env } from './env.js'
import logger from '../utils/logger.js'

const { Pool } = pg

/** Remove sslmode from query string — pg v8+ maps sslmode=require → verify-full, which breaks relaxed TLS below. */
function stripSslModeParam(connectionString: string): string {
  const q = connectionString.indexOf('?')
  if (q === -1) return connectionString
  const base = connectionString.slice(0, q)
  const params = new URLSearchParams(connectionString.slice(q + 1))
  params.delete('sslmode')
  const rest = params.toString()
  return rest ? `${base}?${rest}` : base
}

/**
 * Supabase + Render: TLS "self-signed certificate in certificate chain".
 * Use a real Pool with ssl.rejectUnauthorized: false, and do not rely on sslmode=require in the URL.
 */
function createPgPool(): pg.Pool {
  const raw = env.DATABASE_URL
  const isSupabase =
    raw.includes('supabase.co') || raw.includes('pooler.supabase.com')
  if (!isSupabase) {
    return new Pool({ connectionString: raw })
  }
  return new Pool({
    connectionString: stripSslModeParam(raw),
    ssl: { rejectUnauthorized: false },
  })
}

const adapter = new PrismaPg(createPgPool())
const prisma = new PrismaClient({ adapter })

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
