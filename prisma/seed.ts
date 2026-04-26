/**
 * Seed: truncates FITORA tables, creates Supabase Auth user + SUPER_ADMIN in DB.
 *
 * Requires: DIRECT_URL or DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_KEY
 * Optional: SEED_SUPER_ADMIN_EMAIL, SEED_SUPER_ADMIN_PASSWORD
 */
import 'dotenv/config'
import pg from 'pg'
import { createClient } from '@supabase/supabase-js'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'

const supabaseUrl = process.env.SUPABASE_URL?.trim()
const serviceKey = process.env.SUPABASE_SERVICE_KEY?.trim()
const email = (process.env.SEED_SUPER_ADMIN_EMAIL ?? 'muhdiskandaraffi99@gmail.com').trim().toLowerCase()
const password = process.env.SEED_SUPER_ADMIN_PASSWORD ?? 'SeedSuperAdmin123!'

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
    user_metadata: { name: 'Seed Super Admin' },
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
        type: 'SUPER_ADMIN',
        status: 'ACTIVE',
        name: 'Seed Super Admin',
        passwordSignupAt: new Date(),
      },
    })
  })

  console.log('Seed complete: SUPER_ADMIN Supabase Auth + DB linked.')
  console.log(`  Email: ${email}`)
  console.log('  Password: (env SEED_SUPER_ADMIN_PASSWORD or default SeedSuperAdmin123!)')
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
