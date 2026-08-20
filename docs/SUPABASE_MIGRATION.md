# Supabase project migration — prod cutover runbook

> **Goal:** move production from the current Supabase project to a new one, preserving all data (users, credentials, Google links, posts, activities, chats, uploads).
> **Old project:** `bkfgzowjizffmopmptdd` (region `ap-southeast-1`) → demoted to dev/staging after cutover.
> **New project:** `<NEW_REF>` → becomes prod-only.
> **Expected downtime:** 20–45 min depending on data size, dominated by the storage object copy.

Throughout this doc, `OLD_REF` = `bkfgzowjizffmopmptdd` and `NEW_REF` = the new project ref.

---

## Why this is not just a database move

Supabase is four coupled services here, not one. A `pg_dump` of `public` alone will produce a system that looks migrated and is actually broken:

| Surface | Coupling | Breaks if skipped |
|---|---|---|
| **Auth** | `User.userId` *is* `auth.users.id` — the FK root of every table | Every row orphaned |
| **Storage** | Buckets `profiles` (public) + `documents` (private) | All avatars, post images, chat images 404 |
| **Realtime** | DB trigger + RLS policies installed by Prisma migrations | Chat silently stops delivering |
| **Stored URLs** | 4 columns hold absolute URLs containing `OLD_REF` | Images 404 even after storage copy |

There is **no DB-level foreign key** from `public.users` to `auth.users` — Prisma manages that relationship in application code. A UUID mismatch will therefore not raise an error; it will just produce empty profiles. Verification (Phase 8) is not optional.

---

## Pre-flight fixes (do these first, on the current setup)

**1. `DIRECT_URL` in `.env.production` points at the pooler.** It is currently:

```
DIRECT_URL="postgresql://postgres.bkfgzowjizffmopmptdd:***@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true"
```

`prisma migrate deploy` needs advisory locks and prepared statements, neither of which survive the transaction pooler — each query may land on a different session backend. Symptom is a hang on the advisory lock, or `prepared statement "s0" already exists`.

Use the **session-mode pooler** on port `5432`:

```
DIRECT_URL="postgresql://postgres.<REF>:<PASSWORD>@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres"
```

Supabase exposes three connection modes, and only one is valid for migrations:

| Host / port | Mode | Use for |
|---|---|---|
| `pooler...:6543` | Transaction (Supavisor) | Runtime queries — `DATABASE_URL` |
| `pooler...:5432` | **Session** | **Migrations — `DIRECT_URL`** |
| `db.<ref>.supabase.co:5432` | Direct | Migrations, but **IPv6-only** |

Do **not** use `db.<ref>.supabase.co:5432` on Railway. Supabase direct connections are IPv6-only without the paid IPv4 add-on; [dns-prefer-ipv4.ts](../src/config/dns-prefer-ipv4.ts) exists in this repo precisely because IPv6 to Supabase has failed before on managed hosts. The session pooler is IPv4-compatible and session-mode at once.

Note the username differs by host: the pooler needs `postgres.<REF>`, the direct host needs plain `postgres`. And the session-mode URL takes **no** `?pgbouncer=true`.

This must be fixed before the new project's first deploy, because Railway runs `db:migrate:deploy` as a `preDeployCommand` ([railway.toml](../railway.toml)). `ensure-db-env.mjs` will not catch it — it only checks that the variables exist, not that the port is valid for migrations.

**2. Take an inventory baseline.** Run against the old DB and save the output — this is what Phase 8 verifies against.

```sql
SELECT 'auth.users'      AS t, count(*) FROM auth.users
UNION ALL SELECT 'auth.identities', count(*) FROM auth.identities
UNION ALL SELECT 'users',           count(*) FROM public.users
UNION ALL SELECT 'profiles',        count(*) FROM public.profiles
UNION ALL SELECT 'posts',           count(*) FROM public.posts
UNION ALL SELECT 'activities',      count(*) FROM public.activities
UNION ALL SELECT 'messages',        count(*) FROM public.messages
UNION ALL SELECT 'documents',       count(*) FROM public.documents
UNION ALL SELECT 'follows',         count(*) FROM public.follows
ORDER BY 1;
```

---

## Phase 0 — Provision

1. Create the new project in **`ap-southeast-1`** (same region — Railway and Vercel edge latency assumptions depend on it).
2. Set a strong DB password; record it.
3. Confirm Realtime is enabled (Dashboard → Database → Replication). Phase 1 depends on `realtime.messages` existing.
4. Create buckets with **exactly** these names and visibility:
   - `profiles` — **public**
   - `documents` — **private**

   Names are hardcoded in [storage.service.ts:45](../src/services/storage/storage.service.ts#L45) and [messages.service.ts:332](../src/services/messages.service.ts#L332). Note that chat images also live in `profiles`.

---

## Phase 1 — Schema (via Prisma, not a dump)

Run migrations against the new project so `_prisma_migrations` is populated correctly and future deploys keep working:

```bash
cd api-ts-prisma
DIRECT_URL="postgresql://postgres.<NEW_REF>:<PASSWORD>@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres" \
  pnpm prisma migrate deploy
```

### Verify the Realtime objects actually installed — this is the highest-risk step

Two migrations install Supabase-specific DB objects behind existence guards:

- [`20260426194000_chat_realtime_broadcast_trigger`](../prisma/migrations/20260426194000_chat_realtime_broadcast_trigger/migration.sql) — wrapped in `IF to_regprocedure('realtime.broadcast_changes(...)') IS NOT NULL` and `IF to_regclass('realtime.messages') IS NOT NULL`
- [`20260426120000_messages_realtime_rls`](../prisma/migrations/20260426120000_messages_realtime_rls/migration.sql) — wrapped in `IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')`

**If Realtime is not provisioned when these run, they no-op, `migrate deploy` exits 0, and chat is silently dead.** Verify explicitly:

```sql
-- Expect 1 row
SELECT tgname FROM pg_trigger WHERE tgname = 'messages_broadcast_changes';

-- Expect 2 rows
SELECT policyname FROM pg_policies
WHERE schemaname = 'realtime' AND tablename = 'messages';

-- Expect public.messages listed
SELECT schemaname, tablename FROM pg_publication_tables
WHERE pubname = 'supabase_realtime';
```

If any come back empty, re-run that single migration's SQL by hand in the SQL Editor once Realtime is up.

---

## Phase 2 — Auth data (users + identities)

This is what preserves logins. `auth.users.encrypted_password` carries password hashes, so existing passwords keep working. `auth.identities` carries the Google OAuth links — **without it, every Google user is locked out** even though their row exists.

Use the Supabase CLI rather than hand-rolled `pg_dump` flags; the set of managed columns changes between platform versions, and the CLI tracks it:

```bash
supabase db dump --db-url "<OLD_DIRECT_URL>" --data-only --schema auth -f auth-data.sql
psql "<NEW_DIRECT_URL>" -f auth-data.sql
```

Check the current [Supabase migration docs](https://supabase.com/docs/guides/platform/migrating-within-supabase) for the exact flags at the time you run this — do not copy stale flags from elsewhere.

**Do not** let anyone sign up on the new project before this restore. A new signup could claim a UUID or email that collides with a migrated row.

---

## Phase 3 — Public data (`--disable-triggers` is mandatory)

```bash
supabase db dump --db-url "<OLD_DIRECT_URL>" --data-only --schema public -f public-data.sql
```

When restoring, **triggers must be disabled**:

```bash
psql "<NEW_DIRECT_URL>" \
  -c "SET session_replication_role = 'replica';" \
  -f public-data.sql \
  -c "SET session_replication_role = 'origin';"
```

**Why this matters specifically here:** `messages_broadcast_changes` fires `AFTER INSERT` on `public.messages` and calls `realtime.broadcast_changes`. A plain restore would broadcast every historical chat message to Realtime — flooding the channel, hammering the Realtime quota, and slowing the restore by orders of magnitude.

Because `_prisma_migrations` lives in `public`, a data-only restore may conflict with the rows Phase 1 already wrote. Exclude it from the dump, or truncate and let the restore repopulate it — either is fine, but do not end up with duplicates.

---

## Phase 4 — Storage objects

Buckets do not travel with a DB dump, and Supabase has no built-in project-to-project copy. Use the bundled script — it walks both buckets recursively, preserves paths exactly, and is safe to re-run (existing destination objects are skipped):

```bash
cd api-ts-prisma

# Inspect first — lists what would be copied, writes nothing
SRC_SUPABASE_URL=https://bkfgzowjizffmopmptdd.supabase.co SRC_SERVICE_KEY=<old service role key> DST_SUPABASE_URL=https://<NEW_REF>.supabase.co DST_SERVICE_KEY=<new service role key>   pnpm storage:copy --dry-run

# Then run for real (drop --dry-run)
```

Buckets must already exist on the destination with matching visibility (Phase 0). The script refuses to run if source and destination are the same project, and exits non-zero if any object fails — re-run to retry only what is missing.

Object **paths must be preserved exactly** — `documents.file_path` and the `avatars/<uuid>.<ext>` / `uploads/<uuid>.<ext>` layout from [storage.service.ts:47-48](../src/services/storage/storage.service.ts#L47-L48) are referenced by DB rows.

After copying, re-apply the bucket policies:

```bash
psql "<NEW_DIRECT_URL>" -f api-ts-prisma/supabase/storage-policies.sql
```

Server-side uploads use the service role and bypass RLS, so these policies only matter if direct client access is added later — but restore them anyway to keep the projects identical.

---

## Phase 5 — Rewrite embedded URLs

Four columns contain absolute URLs built by `getPublicUrl()` and therefore embed `OLD_REF`:

| Table | Column | Notes |
|---|---|---|
| `documents` | `file_url` | primary avatar/document URL |
| `documents` | `file_path` | usually a relative path, **but** holds absolute Google avatar URLs ([oauth.service.ts:119](../src/services/auth/oauth.service.ts#L119)) |
| `posts` | `image_url` | |
| `chat_rooms` | `picture_url` | |

Run **after** Phase 3, against the new DB:

```sql
BEGIN;

UPDATE public.documents
   SET file_url = REPLACE(file_url, 'bkfgzowjizffmopmptdd', '<NEW_REF>')
 WHERE file_url LIKE '%bkfgzowjizffmopmptdd%';

UPDATE public.documents
   SET file_path = REPLACE(file_path, 'bkfgzowjizffmopmptdd', '<NEW_REF>')
 WHERE file_path LIKE '%bkfgzowjizffmopmptdd%';

UPDATE public.posts
   SET image_url = REPLACE(image_url, 'bkfgzowjizffmopmptdd', '<NEW_REF>')
 WHERE image_url LIKE '%bkfgzowjizffmopmptdd%';

UPDATE public.chat_rooms
   SET picture_url = REPLACE(picture_url, 'bkfgzowjizffmopmptdd', '<NEW_REF>')
 WHERE picture_url LIKE '%bkfgzowjizffmopmptdd%';

-- Must return 0 before committing
SELECT
  (SELECT count(*) FROM public.documents  WHERE file_url   LIKE '%bkfgzowjizffmopmptdd%')
+ (SELECT count(*) FROM public.documents  WHERE file_path  LIKE '%bkfgzowjizffmopmptdd%')
+ (SELECT count(*) FROM public.posts      WHERE image_url  LIKE '%bkfgzowjizffmopmptdd%')
+ (SELECT count(*) FROM public.chat_rooms WHERE picture_url LIKE '%bkfgzowjizffmopmptdd%') AS remaining;

COMMIT;
```

Project refs are always 20 characters, so `VarChar(500)` / `VarChar(512)` columns cannot truncate.

Google avatar URLs point at `googleusercontent.com`, not Supabase — they are untouched by these statements and remain valid. That is correct behaviour.

---

## Phase 6 — Reconfigure Auth

None of this comes across in a dump.

**Google OAuth**
1. Supabase → Authentication → Providers → Google: paste the same client ID and secret.
2. Google Cloud Console → Credentials → add the new authorized redirect URI:
   `https://<NEW_REF>.supabase.co/auth/v1/callback`
   Keep the old URI until the old project is fully retired.

**Redirect allowlist** — Authentication → URL Configuration. Must cover every origin in `FRONTEND_URL`:
- `https://dev-client-fitora.vercel.app`
- `https://uatfitora.vercel.app`
- `http://localhost:3000`

The frontend uses `flowType: "implicit"` ([client.ts:10](https://github.com/Izaffsd/fitora/blob/main/lib/supabase/client.ts#L10)), so a missing redirect URL fails at the callback with a fragment error rather than a clean message.

**Email / SMTP** — re-point Resend (or the custom SMTP config) and re-apply any customised Auth email templates.

**JWT expiry** — align with `REFRESH_COOKIE_MAX_AGE_SEC` (default 7 days). See the note in [env.ts:21-24](../src/config/env.ts#L21-L24).

---

## Phase 7 — Cutover

Announce a maintenance window; [app/maintenance/page.tsx](https://github.com/Izaffsd/fitora/blob/main/app/maintenance/page.tsx) exists for this.

1. **Freeze writes** on the old project (pause the Railway API service).
2. Re-run Phases 3–5 for any delta written since the first dump, or accept the dump as final if the window covers it.
3. **Update environment variables:**

   | Platform | Variables |
   |---|---|
   | Railway (API) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`, `DATABASE_URL`, `DIRECT_URL` |
   | Vercel (frontend) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
   | Vercel (admin) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` |

4. **Redeploy both Vercel apps — changing the variable is not enough.** `NEXT_PUBLIC_*` values are inlined at build time, and `next.config` derives image `remotePatterns` from `NEXT_PUBLIC_SUPABASE_URL` ([next.config.ts:105](https://github.com/Izaffsd/fitora/blob/main/next.config.ts#L105)). Without a rebuild, every image is blocked by the Next image optimiser even though the URLs are correct.

5. **Flush Upstash Redis.** Stale entries otherwise serve old-project data across the cutover:

   | Cache | TTL | Impact if not flushed |
   |---|---|---|
   | Signed URL cache | `3000s` (**50 min**) | URLs point at the old project |
   | Auth token cache | `90s` | Brief 401s |
   | Refresh token fingerprints | `86400s` | Refresh rejections |
   | API response caches | varies | Stale reads |

   Either `FLUSHDB`, or bump `CACHE_API_VERSION` (which invalidates `cache:api:v*` without a SCAN) — but note that `CACHE_API_VERSION` does **not** cover the signed-URL or auth-token caches, so a flush is safer.

6. Set `EMAIL_OTP_PEPPER` explicitly on the new deployment if it is not already. It falls back to `SUPABASE_SERVICE_KEY` ([emailVerifyOtp.ts:13](../src/redis/emailVerifyOtp.ts#L13)); since the service key is changing, any pending OTPs would be invalidated. The current `.env.production` does set it — carry the same value across so in-flight verifications survive.

7. Unpause the API and confirm `/api/v1/health` reports `database: connected`, `cache: connected`.

---

## Phase 8 — Verification

Do not declare done until all of these pass.

**Data integrity**

```sql
-- Re-run the Phase 0 inventory. Counts must match.

-- Must return 0: public users with no matching auth user
SELECT count(*) FROM public.users u
 WHERE NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.user_id);

-- Must return 0: auth users with no public row (excluding any never-bootstrapped)
SELECT count(*) FROM auth.users a
 WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.user_id = a.id);

-- Google links survived
SELECT provider, count(*) FROM auth.identities GROUP BY provider;
```

**Functional smoke test** — these exercise each coupled surface:

| Check | Covers |
|---|---|
| Log in with an existing email + password | `auth.users.encrypted_password` migrated |
| Log in with an existing Google account | `auth.identities` migrated + OAuth reconfigured |
| Load the feed — post images render | URL rewrite + storage copy + Vercel rebuild |
| Open a profile — avatar renders | `documents.file_url` rewrite |
| Send a chat message in an existing room | Realtime trigger + RLS policies |
| Receive that message in a second browser | `realtime.messages` policies |
| Upload a new profile picture | Bucket exists, correct visibility, service key valid |
| Trigger a password reset email | SMTP reconfigured |
| Admin login at the backoffice | Role gate + shared auth |

The chat checks are the ones most likely to fail silently — prioritise them.

---

## Phase 9 — Demote the old project

Once verification passes and you have held a stable window (suggest 48h):

1. Point local `.env` and any Vercel preview deployments at `OLD_REF`.
2. Update [.env.example](../.env.example) / [.env.production.example](../.env.production.example) so the split is documented.
3. Remove the production origins (`dev-client-fitora.vercel.app`, `uatfitora.vercel.app`) from the **old** project's Auth redirect allowlist, so a stale build cannot authenticate against staging.
4. Consider scrubbing or reducing PII in the old project now that it is non-production.

This removes the current situation where one Supabase project backs local dev, UAT, and production simultaneously.

---

## Rollback

Rollback is cheap up until Phase 7 step 3, and expensive after.

- **Before env vars change:** simply abandon the new project. Nothing in production has moved.
- **After env vars change:** revert the Railway and Vercel variables, redeploy both Vercel apps, flush Redis again. Any writes that landed on the new project during the window are lost unless manually re-exported — so keep the window short and keep the old project untouched (do not delete it) until Phase 9 completes.

Keep the old project running for at least one full billing cycle regardless.
