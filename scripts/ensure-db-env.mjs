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

/**
 * `prisma migrate deploy` needs advisory locks and prepared statements. Neither
 * survives Supabase's transaction pooler (port 6543), where consecutive queries
 * may land on different session backends — the symptom is a silent hang on the
 * advisory lock, not an error. Fail fast with an actionable message instead.
 *
 * Valid for migrations: the session-mode pooler on port 5432, or a direct
 * `db.<ref>.supabase.co:5432` connection (IPv6-only — usually unreachable from
 * Railway/Render, hence the pooler recommendation).
 */
function assertMigrationUrlUsesSessionMode(rawUrl) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    return // not parseable (e.g. socket path) — let Prisma report it
  }

  const isTransactionPooler =
    parsed.port === '6543' || parsed.searchParams.get('pgbouncer') === 'true'

  if (!isTransactionPooler) return

  console.error('')
  console.error('ERROR: The migration connection URL points at the transaction pooler.')
  console.error('')
  console.error(`  host: ${parsed.hostname}`)
  console.error(`  port: ${parsed.port || '(default)'}`)
  console.error(`  pgbouncer: ${parsed.searchParams.get('pgbouncer') ?? '(unset)'}`)
  console.error('')
  console.error('prisma migrate deploy needs SESSION mode. Transaction mode (6543) cannot hold')
  console.error('the advisory lock migrations rely on, so the deploy hangs instead of failing.')
  console.error('')
  console.error('Fix DIRECT_URL to use the session pooler — same host, port 5432, no pgbouncer flag:')
  console.error('  postgresql://postgres.<REF>:<PASSWORD>@<region>.pooler.supabase.com:5432/postgres')
  console.error('')
  console.error('Leave DATABASE_URL on 6543 with ?pgbouncer=true — that is correct for runtime.')
  console.error('')
  console.error('Set this in the platform dashboard (Railway → Variables); .env files are not read there.')
  console.error('')
  process.exit(1)
}

// prisma.config.ts prefers DIRECT_URL for migrations
if (!isSet('DIRECT_URL') && isSet('DATABASE_URL_DIRECT')) {
  process.env.DIRECT_URL = process.env.DATABASE_URL_DIRECT.trim()
}

assertMigrationUrlUsesSessionMode(migrateUrl())

if (!isSet('DATABASE_URL')) {
  console.error('ERROR: DATABASE_URL is required for API runtime (set it in Railway Variables).')
  process.exit(1)
}
