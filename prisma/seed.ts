/**
 * Seed: truncates FITORA tables, creates Supabase Auth user + SUPER_ADMIN in DB.
 *
 * Requires: DIRECT_URL or DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_KEY,
 *           SEED_SUPER_ADMIN_EMAIL, SEED_SUPER_ADMIN_PASSWORD
 * Optional: SEED_SUPER_ADMIN_USERNAME (defaults to sanitized local-part of email)
 */
import 'dotenv/config'
import pg from 'pg'
import { createClient } from '@supabase/supabase-js'
import { PrismaClient } from '@prisma/client'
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
const email = requireEnv('SEED_SUPER_ADMIN_EMAIL', process.env.SEED_SUPER_ADMIN_EMAIL).toLowerCase()
const password = requireEnv('SEED_SUPER_ADMIN_PASSWORD', process.env.SEED_SUPER_ADMIN_PASSWORD)

/** Derive a valid unique username from the seed email local-part (User.username is required). */
function usernameFromEmail(e: string): string {
  const local = e.split('@')[0] ?? 'superadmin'
  let u = local.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase()
  if (u.length < 3) u = `sa_${u || 'admin'}`
  return u.slice(0, 50)
}

const username = (() => {
  const fromEnv = process.env.SEED_SUPER_ADMIN_USERNAME?.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 50)
  if (fromEnv && fromEnv.length >= 3) return fromEnv
  return usernameFromEmail(email)
})()

const connectionString =
  process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim()

if (!connectionString) {
  console.error('DIRECT_URL or DATABASE_URL is required')
  process.exit(1)
}
if (!supabaseUrl || !serviceKey) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY are required')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const pool = new pg.Pool({ connectionString })
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })

async function deleteAuthUserByEmail(target: string): Promise<void> {
  const perPage = 200
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage })
    if (error) throw error
    const found = data.users.find((u) => u.email?.toLowerCase() === target)
    if (found) {
      const { error: delErr } = await supabase.auth.admin.deleteUser(found.id)
      if (delErr) throw delErr
      console.log('Removed existing Auth user for', target)
      return
    }
    if (data.users.length < perPage) break
  }
}

async function main(): Promise<void> {
  await deleteAuthUserByEmail(email)

  const { data: created, error: createErr } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name: 'Seed Super Admin', username },
  })

  if (createErr || !created.user) {
    console.error('createUser failed:', createErr?.message ?? 'no user')
    process.exit(1)
  }

  const uid = created.user.id

  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      'TRUNCATE TABLE "likes", comments, posts, activities, messages, chat_room_members, chat_rooms, chatbot_messages, weekly_stats, user_goals, documents, profiles, users CASCADE;',
    )

    await tx.user.create({
      data: {
        userId: uid,
        username,
        type: 'SUPER_ADMIN',
        status: 'ACTIVE',
        name: 'Seed Super Admin',
        passwordSignupAt: new Date(),
      },
    })
  })

  console.log('Seed complete: SUPER_ADMIN Supabase Auth + DB linked.')
  console.log(`  Username: ${username}`)
  console.log('  Password: (env SEED_SUPER_ADMIN_PASSWORD)')
  console.log('  Login: POST /api/v1/auth/login')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
    await pool.end()
  })
