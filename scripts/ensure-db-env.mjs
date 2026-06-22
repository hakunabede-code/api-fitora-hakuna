#!/usr/bin/env node
/**
 * Fail fast before prisma migrate when DB env vars are missing on the host.
 * Railway/Render do not load .env files — variables must be set in the dashboard.
 */

const PLACEHOLDER = '127.0.0.1:5432/build'

function isSet(name) {
  const v = process.env[name]?.trim()
  return Boolean(v && v.length > 0)
}

function migrateUrl() {
  return (
    process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL_DIRECT?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ''
  )
}

const url = migrateUrl()

if (!url || url.includes(PLACEHOLDER)) {
  console.error('')
  console.error('ERROR: Database environment variables are not configured on this host.')
  console.error('')
  console.error('Railway → your API service → Variables → paste from api-ts-prisma/.env:')
  console.error('  DATABASE_URL  (Supabase pooler, port 6543)')
  console.error('  DIRECT_URL    (Supabase direct, port 5432)')
  console.error('')
  console.error('Status:')
  console.error(`  DATABASE_URL=${isSet('DATABASE_URL') ? 'set' : 'MISSING'}`)
  console.error(`  DIRECT_URL=${isSet('DIRECT_URL') ? 'set' : 'MISSING'}`)
  console.error(`  DATABASE_URL_DIRECT=${isSet('DATABASE_URL_DIRECT') ? 'set' : 'MISSING'}`)
  console.error('')
  console.error('See api-ts-prisma/.env.production.example')
  process.exit(1)
}

// prisma.config.ts prefers DIRECT_URL for migrations
if (!isSet('DIRECT_URL') && isSet('DATABASE_URL_DIRECT')) {
  process.env.DIRECT_URL = process.env.DATABASE_URL_DIRECT.trim()
}

if (!isSet('DATABASE_URL')) {
  console.error('ERROR: DATABASE_URL is required for API runtime (set it in Railway Variables).')
  process.exit(1)
}
