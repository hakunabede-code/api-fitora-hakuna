/**
 * Shrinks avatars and post photos that were stored before uploads were
 * compressed (see src/services/storage/image-compress.ts). Phones uploaded
 * 2–5 MB originals, so a feed of ten posts downloaded ~20 MB.
 *
 * Dry run by default: lists what it would change and how much that saves.
 * Files the database lists but storage no longer has are skipped, then listed
 * at the end with where they are still used (a current avatar, a post).
 * Photos linked from another site (a Google sign-in avatar is stored as its
 * full URL) are not ours to shrink: they are only checked to still load.
 *
 * With --apply, each original is first saved under --backup (default
 * ./storage-backup, ignored by git) and only then replaced in place: same
 * bucket, same path, so every link and database reference keeps working.
 * `manifest.jsonl` in the backup folder records each file's original type; to
 * undo one, upload its backup file back to the same path with that type.
 *
 * Usage (from api-ts-prisma/):
 *   pnpm storage:compress --env .env.production              # dry run
 *   pnpm storage:compress --env .env.production --apply
 * Options: --limit 20   --category PROFILE_PICTURE|ACTIVITY_MEDIA   --backup <dir>
 */
import { readFileSync } from 'node:fs'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { config as loadEnv, parse as parseEnv } from 'dotenv'

const args = process.argv.slice(2)
const option = (name: string) => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}

// The database and the storage must come from the same project. Mixing a
// production database with another project's storage would match nothing at
// best, so the file must define all three itself.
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
loadEnv({ quiet: true }) // fills anything else the app's env check asks for, without overriding

const apply = args.includes('--apply')
const limit = Number(option('--limit')) || undefined
const backupDir = path.resolve(option('--backup') ?? 'storage-backup')

const { db } = await import('../src/repositories/base.repository.js')
const { supabaseAdmin } = await import('../src/config/supabase.js')
const { compressImage, STORED_IMAGE_EDGE } = await import('../src/services/storage/image-compress.js')
type Category = 'PROFILE_PICTURE' | 'ACTIVITY_MEDIA'

const categories = (Object.keys(STORED_IMAGE_EDGE) as Category[]).filter(
  (c) => !option('--category') || c === option('--category'),
)
/** Not worth rewriting a file for less than this. */
const MIN_SAVING = 0.2
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(2)} MB`

console.log(`Storage: ${new URL(fromFile.SUPABASE_URL!).host}`)
console.log(apply ? `APPLY: originals are saved to ${backupDir} first.\n` : 'Dry run: nothing is changed.\n')

const docs = await db.document.findMany({
  where: {
    deletedAt: null,
    category: { in: categories },
    mimeType: { startsWith: 'image/' },
    // Ours already: compressed on upload, or by an earlier run of this script.
    NOT: { mimeType: 'image/webp' },
  },
  select: {
    documentId: true,
    userId: true,
    category: true,
    filePath: true,
    mimeType: true,
    createdAt: true,
    user: { select: { username: true } },
  },
  orderBy: { createdAt: 'desc' },
  take: limit,
})

/** A full URL, not a path in our buckets: Google sign-in avatars are saved this way. */
const isExternal = (filePath: string) => /^https?:\/\//i.test(filePath)
const external = docs.filter((d) => isExternal(d.filePath))
const stored = docs.filter((d) => !isExternal(d.filePath))

const totals = { before: 0, after: 0, changed: 0, kept: 0, missing: 0, failed: 0 }
const missing: typeof docs = []
for (const doc of stored) {
  const category = doc.category as Category
  const bucket = category === 'PROFILE_PICTURE' ? 'profiles' : 'documents'
  const download = await supabaseAdmin.storage.from(bucket).download(doc.filePath)
  if (download.error || !download.data) {
    totals.missing += 1
    missing.push(doc)
    continue
  }
  const original = Buffer.from(await download.data.arrayBuffer())
  const smaller = await compressImage(original, STORED_IMAGE_EDGE[category]!)
  if (!smaller || smaller.buffer.length > original.length * (1 - MIN_SAVING)) {
    totals.kept += 1
    continue
  }
  console.log(`${mb(original.length).padStart(9)} -> ${mb(smaller.buffer.length).padStart(8)}  ${bucket}/${doc.filePath}`)
  totals.before += original.length
  totals.after += smaller.buffer.length
  if (!apply) {
    totals.changed += 1
    continue
  }

  const backupPath = path.join(backupDir, bucket, doc.filePath)
  await mkdir(path.dirname(backupPath), { recursive: true })
  await writeFile(backupPath, original)
  await appendFile(
    path.join(backupDir, 'manifest.jsonl'),
    `${JSON.stringify({ documentId: doc.documentId, bucket, path: doc.filePath, mimeType: doc.mimeType, bytes: original.length })}\n`,
  )
  const upload = await supabaseAdmin.storage.from(bucket).update(doc.filePath, smaller.buffer, {
    contentType: smaller.mime,
    cacheControl: '31536000',
  })
  if (upload.error) {
    console.error(`  failed: ${upload.error.message}`)
    totals.failed += 1
    continue
  }
  await db.document.update({
    where: { documentId: doc.documentId },
    data: { mimeType: smaller.mime, fileSize: BigInt(smaller.buffer.length) },
  })
  totals.changed += 1
}

console.log(
  `\n${stored.length} checked: ${totals.changed} ${apply ? 'shrunk' : 'would shrink'}, ${totals.kept} already small, ` +
    `${totals.missing} missing in storage, ${totals.failed} failed.`,
)
console.log(`${mb(totals.before)} -> ${mb(totals.after)}`)

/** Whether a photo on another site still loads. Reads only. */
async function loads(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    await res.body?.cancel()
    return res.ok
  } catch {
    return false
  }
}
const brokenExternal: typeof docs = []
for (const doc of external) {
  if (!(await loads(doc.filePath))) brokenExternal.push(doc)
}
if (external.length > 0) {
  console.log(
    `${external.length} linked from another site (Google sign-in photos), not in our storage: ` +
      `${external.length - brokenExternal.length} load, ${brokenExternal.length} broken.`,
  )
}

/** Where a file that storage no longer has is still referenced. Reads only. */
async function usedBy(doc: (typeof docs)[number]): Promise<string> {
  const who = `@${doc.user.username ?? doc.userId}`
  if (doc.category === 'PROFILE_PICTURE') {
    // The newest live profile picture is the one the app shows.
    const current = await db.document.findFirst({
      where: { userId: doc.userId, category: 'PROFILE_PICTURE', deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { documentId: true },
    })
    return current?.documentId === doc.documentId
      ? `current avatar of ${who}: shows as broken`
      : `an older avatar of ${who}: not shown`
  }
  const posts = await db.post.findMany({
    where: { OR: [{ imageUrl: { contains: doc.filePath } }, { imageUrl2: { contains: doc.filePath } }] },
    select: { id: true },
  })
  return posts.length > 0
    ? `photo in post ${posts.map((p) => p.id).join(', ')} by ${who}: shows as broken`
    : `uploaded by ${who}, in no post: not shown`
}

if (missing.length > 0) {
  console.log('\nIn the database but not in storage:')
  for (const doc of missing) {
    const bucket = doc.category === 'PROFILE_PICTURE' ? 'profiles' : 'documents'
    console.log(`  ${bucket}/${doc.filePath}  (${doc.createdAt.toISOString().slice(0, 10)})  ${await usedBy(doc)}`)
  }
}
if (brokenExternal.length > 0) {
  console.log('\nLinked from another site, no longer loading:')
  for (const doc of brokenExternal) {
    console.log(`  ${doc.filePath}  (${doc.createdAt.toISOString().slice(0, 10)})  ${await usedBy(doc)}`)
  }
}
await db.$disconnect()
