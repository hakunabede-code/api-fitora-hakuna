/**
 * Create or refresh a Supabase Auth user + Prisma `users` row (ADMIN / SUPER_ADMIN).
 * Does not truncate other data (unlike prisma/seed.ts).
 *
 * Usage:
 *   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='your-secure-password' pnpm db:create-admin
 *
 * Optional: ADMIN_USERNAME, ADMIN_TYPE (ADMIN | SUPER_ADMIN, default SUPER_ADMIN)
 */
import 'dotenv/config'

if (process.platform === 'win32' && !process.env.DATABASE_DNS_FORCE_IPV4) {
  process.env.DATABASE_DNS_FORCE_IPV4 = 'true'
}

import '../src/config/dns-prefer-ipv4.ts'
import pg from 'pg'
import { createClient } from '@supabase/supabase-js'
import { PrismaClient, UserType } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'

function requireEnv(name: string, value: string | undefined): string {
  const v = value?.trim()
  if (!v) {
    console.error(`${name} is required`)
    process.exit(1)
  }
  return v
}

const supabaseUrl = process.env.SUPABASE_URL?.trim()
const serviceKey = process.env.SUPABASE_SERVICE_KEY?.trim()
const email = requireEnv('ADMIN_EMAIL', process.env.ADMIN_EMAIL).toLowerCase()
const password = requireEnv('ADMIN_PASSWORD', process.env.ADMIN_PASSWORD)

const adminType = (process.env.ADMIN_TYPE?.trim().toUpperCase() ?? 'SUPER_ADMIN') as UserType
if (adminType !== 'ADMIN' && adminType !== 'SUPER_ADMIN') {
  console.error('ADMIN_TYPE must be ADMIN or SUPER_ADMIN')
  process.exit(1)
}

function usernameFromEmail(e: string): string {
  const local = e.split('@')[0] ?? 'admin'
  let u = local.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase()
  if (u.length < 3) u = `ad_${u || 'admin'}`
  return u.slice(0, 50)
}

const username = (() => {
  const fromEnv = process.env.ADMIN_USERNAME?.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 50)
  if (fromEnv && fromEnv.length >= 3) return fromEnv
  return usernameFromEmail(email)
})()

function connectionCandidates(): string[] {
  const urls = [
    process.env.DATABASE_URL_DIRECT?.trim(),
    process.env.DIRECT_URL?.trim(),
    process.env.DATABASE_URL?.trim(),
  ].filter((u): u is string => Boolean(u))
  return [...new Set(urls)]
}

function stripSslModeParam(connectionString: string): string {
  const q = connectionString.indexOf('?')
  if (q === -1) return connectionString
  const base = connectionString.slice(0, q)
  const params = new URLSearchParams(connectionString.slice(q + 1))
  params.delete('sslmode')
  const rest = params.toString()
  return rest ? `${base}?${rest}` : base
}

function createPgPool(connectionString: string): pg.Pool {
  const isSupabase =
    connectionString.includes('supabase.co') || connectionString.includes('pooler.supabase.com')
  const url = isSupabase ? stripSslModeParam(connectionString) : connectionString
  return new pg.Pool({
    connectionString: url,
    ...(isSupabase ? { ssl: { rejectUnauthorized: false } } : {}),
    max: 2,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  })
}

function isConnectionError(code: string): boolean {
  return code === 'P1001' || code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || code === 'ENOTFOUND'
}

if (connectionCandidates().length === 0) {
  console.error('DATABASE_URL_DIRECT, DIRECT_URL, or DATABASE_URL is required')
  process.exit(1)
}
if (!supabaseUrl || !serviceKey) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY are required')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function findAuthUserByEmail(target: string) {
  const perPage = 200
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage })
    if (error) throw error
    const found = data.users.find((u) => u.email?.toLowerCase() === target)
    if (found) return found
    if (data.users.length < perPage) break
  }
  return null
}

async function upsertPrismaUser(prisma: PrismaClient, uid: string): Promise<void> {
  const byId = await prisma.user.findUnique({ where: { userId: uid } })
  const byUsername = await prisma.user.findUnique({ where: { username } })

  if (byUsername && byUsername.userId !== uid) {
    console.error(`Username "${username}" is already taken by another user`)
    process.exit(1)
  }

  if (byId) {
    await prisma.user.update({
      where: { userId: uid },
      data: {
        username,
        type: adminType,
        status: 'ACTIVE',
        name: 'Backoffice Admin',
        deletedAt: null,
        passwordSignupAt: new Date(),
      },
    })
    console.log('Updated Prisma user row')
  } else {
    await prisma.user.create({
      data: {
        userId: uid,
        username,
        type: adminType,
        status: 'ACTIVE',
        name: 'Backoffice Admin',
        passwordSignupAt: new Date(),
      },
    })
    console.log('Created Prisma user row')
  }
}

async function withDatabase<T>(fn: (prisma: PrismaClient) => Promise<T>): Promise<T> {
  const candidates = connectionCandidates()
  let lastError: unknown

  for (const url of candidates) {
    const pool = createPgPool(url)
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const label = url.includes('pooler') ? 'pooler' : 'direct'
    try {
      await prisma.$queryRaw`SELECT 1`
      const result = await fn(prisma)
      await prisma.$disconnect()
      await pool.end()
      console.log(`Database connected (${label})`)
      return result
    } catch (e) {
      lastError = e
      await prisma.$disconnect().catch(() => {})
      await pool.end().catch(() => {})
      const code = e && typeof e === 'object' && 'code' in e ? String(e.code) : ''
      if (isConnectionError(code)) {
        console.warn(`Database unreachable via ${label}, trying next URL…`)
        continue
      }
      throw e
    }
  }

  throw lastError
}

function printSqlFallback(uid: string): void {
  console.error('\nDatabase unreachable — Supabase Auth user is ready but the `users` row is missing.')
  console.error('Run in Supabase SQL Editor:\n')
  console.error(`INSERT INTO users (user_id, type, status, username, name, password_signup_at, created_at, updated_at)
VALUES ('${uid}', '${adminType}', 'ACTIVE', '${username}', 'Backoffice Admin', NOW(), NOW(), NOW())
ON CONFLICT (user_id) DO UPDATE SET
  type = EXCLUDED.type, status = EXCLUDED.status, username = EXCLUDED.username,
  name = EXCLUDED.name, deleted_at = NULL, password_signup_at = NOW(), updated_at = NOW();`)
  console.error('\nTips: check VPN/firewall, or set DATABASE_DNS_FORCE_IPV4=true in .env')
  console.error('Re-run `pnpm db:create-admin` when the database is reachable.')
}

async function main(): Promise<void> {
  const existing = await findAuthUserByEmail(email)
  let uid: string

  if (existing) {
    uid = existing.id
    const { error: updateErr } = await supabase.auth.admin.updateUserById(uid, {
      password,
      email_confirm: true,
      user_metadata: { name: 'Backoffice Admin', username },
    })
    if (updateErr) throw updateErr
    console.log('Updated Supabase Auth user')
  } else {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name: 'Backoffice Admin', username },
    })
    if (createErr || !created.user) {
      console.error('createUser failed:', createErr?.message ?? 'no user')
      process.exit(1)
    }
    uid = created.user.id
    console.log('Created Supabase Auth user')
  }

  try {
    await withDatabase((prisma) => upsertPrismaUser(prisma, uid))
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? String(e.code) : ''
    if (isConnectionError(code)) {
      printSqlFallback(uid)
      process.exit(1)
    }
    throw e
  }

  console.log('Admin account ready.')
  console.log(`  Username: ${username}`)
  console.log(`  Type:     ${adminType}`)
  console.log('  Login: POST /api/v1/auth/login')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
