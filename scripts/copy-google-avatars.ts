/**
 * Copies Google sign-in avatars that are still stored as a link to Google into our
 * own storage, as a small WebP (see src/services/auth/googleAvatar.ts). New Google
 * sign-ins get their copy on their own; this is for the accounts made before that.
 *
 * Each avatar row is updated in place, so it stays the user's current avatar. A row
 * whose photo no longer loads from Google is left as it is and listed.
 *
 * Dry run by default: lists the rows it would copy and how big Google serves them.
 *
 * Usage (from api-ts-prisma/):
 *   pnpm avatars:copy-google --env .env.production            # dry run
 *   pnpm avatars:copy-google --env .env.production --apply
 */
import { readFileSync } from 'node:fs'
import { config as loadEnv, parse as parseEnv } from 'dotenv'

const args = process.argv.slice(2)
const option = (name: string) => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}

// The database and the storage must come from the same project, so the file must
// define all three itself.
const envFile = option('--env')
if (!envFile) {
  console.error('Pass --env <file>, e.g. --env .env.production')
  process.exit(1)
}
const fromFile = parseEnv(readFileSync(envFile))
for (const key of ['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) {
  if (!fromFile[key]?.trim()) {
    console.error(`${envFile} does not define ${key}.`)
    process.exit(1)
  }
}
loadEnv({ path: envFile, override: true, quiet: true })
loadEnv({ quiet: true })

const apply = args.includes('--apply')

const { db } = await import('../src/repositories/base.repository.js')
const { copyGoogleAvatarToStorage, googleAvatarAtSize, isGoogleAvatarUrl } = await import(
  '../src/services/auth/googleAvatar.js'
)

console.log(`Storage: ${new URL(fromFile.SUPABASE_URL!).host}`)
console.log(apply ? 'APPLY: copying into storage.\n' : 'Dry run: nothing is changed.\n')

const rows = await db.document.findMany({
  where: {
    deletedAt: null,
    category: 'PROFILE_PICTURE',
    filePath: { startsWith: 'https://' },
  },
  select: { documentId: true, userId: true, filePath: true, user: { select: { username: true } } },
  orderBy: { createdAt: 'desc' },
})
const google = rows.filter((r) => isGoogleAvatarUrl(r.filePath))

let copied = 0
const failed: string[] = []
for (const row of google) {
  const who = `@${row.user.username ?? row.userId}`
  if (!apply) {
    const res = await fetch(googleAvatarAtSize(row.filePath), { signal: AbortSignal.timeout(10_000) }).catch(() => null)
    const bytes = res?.ok ? (await res.arrayBuffer()).byteLength : null
    console.log(`  ${who.padEnd(24)} ${bytes == null ? 'does not load' : `${(bytes / 1024).toFixed(1)} KB from Google`}`)
    if (bytes == null) failed.push(who)
    continue
  }
  if (await copyGoogleAvatarToStorage(row)) {
    copied += 1
    console.log(`  ${who}: copied`)
  } else {
    failed.push(who)
    console.log(`  ${who}: kept the Google link`)
  }
}

console.log(
  `\n${google.length} Google avatars: ${apply ? `${copied} copied` : `${google.length - failed.length} would be copied`}` +
    (failed.length ? `, ${failed.length} ${apply ? 'not copied' : 'do not load'} (${failed.join(', ')})` : '') +
    '.',
)
await db.$disconnect()
