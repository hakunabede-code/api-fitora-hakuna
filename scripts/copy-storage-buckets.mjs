#!/usr/bin/env node
/**
 * Copy Supabase Storage objects between projects (migration Phase 4).
 *
 * Supabase has no project-to-project bucket copy, and buckets do NOT travel
 * with a `pg_dump`. Object paths must be preserved exactly — `documents.file_path`
 * and `documents.file_url` in Postgres reference them, so a renamed object is a
 * broken avatar.
 *
 * Usage:
 *   SRC_SUPABASE_URL=https://<old>.supabase.co \
 *   SRC_SERVICE_KEY=<old service role key> \
 *   DST_SUPABASE_URL=https://<new>.supabase.co \
 *   DST_SERVICE_KEY=<new service role key> \
 *   node scripts/copy-storage-buckets.mjs [--dry-run] [--bucket profiles]
 *
 * Buckets must already exist on the destination with matching visibility:
 *   profiles  → PUBLIC   (avatars AND chat images — see messages.service.ts)
 *   documents → PRIVATE
 *
 * Safe to re-run: existing destination objects are skipped unless --overwrite.
 */

import { createClient } from '@supabase/supabase-js'

const BUCKETS = ['profiles', 'documents']
const PAGE_SIZE = 100
const CONCURRENCY = 5

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const overwrite = args.includes('--overwrite')
const onlyBucketIdx = args.indexOf('--bucket')
const onlyBucket = onlyBucketIdx !== -1 ? args[onlyBucketIdx + 1] : null

function requireEnv(name) {
  const v = process.env[name]?.trim()
  if (!v) {
    console.error(`ERROR: ${name} is required.`)
    console.error('')
    console.error('Required: SRC_SUPABASE_URL, SRC_SERVICE_KEY, DST_SUPABASE_URL, DST_SERVICE_KEY')
    process.exit(1)
  }
  return v
}

const SRC_URL = requireEnv('SRC_SUPABASE_URL')
const SRC_KEY = requireEnv('SRC_SERVICE_KEY')
const DST_URL = requireEnv('DST_SUPABASE_URL')
const DST_KEY = requireEnv('DST_SERVICE_KEY')

if (SRC_URL === DST_URL) {
  console.error('ERROR: source and destination are the same project. Refusing to run.')
  process.exit(1)
}

const clientOpts = { auth: { autoRefreshToken: false, persistSession: false } }
const src = createClient(SRC_URL, SRC_KEY, clientOpts)
const dst = createClient(DST_URL, DST_KEY, clientOpts)

/** Storage `list` is per-prefix, not recursive — walk folders depth-first. */
async function listAllObjects(client, bucket, prefix = '') {
  const found = []
  let offset = 0

  for (;;) {
    const { data, error } = await client.storage.from(bucket).list(prefix, {
      limit: PAGE_SIZE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    })
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`)
    if (!data || data.length === 0) break

    for (const entry of data) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      // Folders come back with a null id; recurse into them.
      if (entry.id === null) {
        found.push(...(await listAllObjects(client, bucket, path)))
      } else {
        found.push({ path, size: entry.metadata?.size ?? null, mime: entry.metadata?.mimetype ?? null })
      }
    }

    if (data.length < PAGE_SIZE) break
    offset += PAGE_SIZE
  }

  return found
}

async function destinationHas(bucket, path) {
  const slash = path.lastIndexOf('/')
  const dir = slash === -1 ? '' : path.slice(0, slash)
  const name = slash === -1 ? path : path.slice(slash + 1)
  const { data, error } = await dst.storage.from(bucket).list(dir, { limit: PAGE_SIZE, search: name })
  if (error) return false
  return (data ?? []).some((e) => e.name === name && e.id !== null)
}

async function copyOne(bucket, obj) {
  if (!overwrite && (await destinationHas(bucket, obj.path))) {
    return 'skipped'
  }
  if (dryRun) return 'would-copy'

  const { data: blob, error: dlErr } = await src.storage.from(bucket).download(obj.path)
  if (dlErr) throw new Error(`download ${bucket}/${obj.path}: ${dlErr.message}`)

  const buffer = Buffer.from(await blob.arrayBuffer())
  const { error: upErr } = await dst.storage.from(bucket).upload(obj.path, buffer, {
    contentType: obj.mime ?? blob.type ?? 'application/octet-stream',
    upsert: overwrite,
  })
  if (upErr) throw new Error(`upload ${bucket}/${obj.path}: ${upErr.message}`)

  return 'copied'
}

/** Bounded worker pool — avoids opening one socket per object on large buckets. */
async function runPool(items, worker) {
  let cursor = 0
  const results = []
  const runners = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    for (;;) {
      const i = cursor++
      if (i >= items.length) return
      results[i] = await worker(items[i], i)
    }
  })
  await Promise.all(runners)
  return results
}

async function main() {
  const buckets = onlyBucket ? [onlyBucket] : BUCKETS
  console.log(`Source:      ${SRC_URL}`)
  console.log(`Destination: ${DST_URL}`)
  console.log(`Buckets:     ${buckets.join(', ')}`)
  console.log(`Mode:        ${dryRun ? 'DRY RUN' : overwrite ? 'copy + overwrite' : 'copy (skip existing)'}`)
  console.log('')

  let failures = 0

  for (const bucket of buckets) {
    process.stdout.write(`[${bucket}] listing… `)
    const objects = await listAllObjects(src, bucket)
    console.log(`${objects.length} object(s)`)

    if (objects.length === 0) continue

    const tally = { copied: 0, skipped: 0, 'would-copy': 0 }
    let done = 0

    await runPool(objects, async (obj) => {
      try {
        const outcome = await copyOne(bucket, obj)
        tally[outcome] += 1
      } catch (err) {
        failures += 1
        console.error(`\n  FAIL ${obj.path}: ${err.message}`)
      }
      done += 1
      if (done % 25 === 0 || done === objects.length) {
        process.stdout.write(`\r  progress: ${done}/${objects.length}`)
      }
    })

    console.log('')
    console.log(`  copied: ${tally.copied}  skipped: ${tally.skipped}  would-copy: ${tally['would-copy']}`)
    console.log('')
  }

  if (failures > 0) {
    console.error(`Completed with ${failures} failure(s). Re-run to retry — copied objects are skipped.`)
    process.exit(1)
  }

  console.log('Done.')
  if (!dryRun) {
    console.log('')
    console.log('Next: re-apply bucket policies, then rewrite embedded URLs (migration Phase 5):')
    console.log('  psql "<NEW_DIRECT_URL>" -f supabase/storage-policies.sql')
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
