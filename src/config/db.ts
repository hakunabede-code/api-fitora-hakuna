import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { env } from './env.js'
import logger from '../utils/logger.js'

/**
 * Supabase + Node `pg` on some hosts (e.g. Render) can fail TLS with
 * "self-signed certificate in certificate chain". Passing `ssl.rejectUnauthorized: false`
 * for Supabase hosts matches common Supabase + Node deployment guidance.
 */
function pgAdapterConfig(): ConstructorParameters<typeof PrismaPg>[0] {
  const url = env.DATABASE_URL
  const needsSupabaseTlsRelax =
    url.includes('supabase.co') ||
    url.includes('pooler.supabase.com') ||
    /sslmode=require/i.test(url)
  if (!needsSupabaseTlsRelax) {
    return { connectionString: url }
  }
  return {
    connectionString: url,
    ssl: { rejectUnauthorized: false },
  }
}

const adapter = new PrismaPg(pgAdapterConfig())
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
