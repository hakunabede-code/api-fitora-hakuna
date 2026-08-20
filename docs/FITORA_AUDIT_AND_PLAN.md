# Fitora — Full Codebase Audit and Enhancement Plan

> **Status:** Phase 1 (audit) + Phase 2 (plan) complete. Phase 3 (execution) underway — see the **2026-08-18 refresh** below, which supersedes the 2026-08-03 pass.
> **Scope:** `api-ts-prisma/`, `frontend-fitora/`, `admin-fitora/` and cross-cutting monorepo concerns.
> **Depth:** Focused (top ~15–25 findings), actionable within 1–2 sprints.
> **Method:** Read-only exploration. No code changed for this document. File paths and line ranges cited from real code as reviewed.

---

## Refresh — 2026-08-18

Re-verified against current code. **The 2026-08-03 pass was wrong on two counts that mattered**, and one systemic issue it never considered turned out to invalidate every CI-related conclusion in this document.

### Correction: A2 is fixed, not open

The 2026-08-03 pass listed A2 (trainer self-activation) as the highest-priority open Critical. It is **fixed**. `trainer.controller.ts` `payment` now throws `501 TRAINER_PAYMENTS_NOT_IMPLEMENTED_501` unless `TRAINER_PAYMENTS_ENABLED=true`; the flag is defined in `env.ts`, defaults to `false`, is unset in `.env.production`, and boot-warns loudly if ever enabled. A regression test exists (`trainer.controller.test.ts`). The service-layer code the previous pass quoted is real but now unreachable.

### The CI findings were all moot — CI never ran

`fullstack-fitora/` **is not a git repository**. It is a working folder holding three independent repos (`api-fitora`, `fitora`, `admin-fitora`), each rooted at its own subdirectory. The shared `.github/workflows/ci.yml` at that level was therefore tracked by nothing and executed by nobody.

Every CI conclusion in this document was drawn from a file GitHub has never seen — including A10, marked ✅ FIXED on 2026-08-03 for "adding `pnpm test` to the API job". The API repo had **zero** workflows; the only workflows GitHub actually ran were `react-doctor.yml` in the frontend and admin repos. The root workflow's `frontend` job also pointed at a `frontend/` directory that does not exist.

**Now fixed** — real workflows live inside each repo:

| Repo | Workflow | Gates |
|---|---|---|
| `api-fitora` | `.github/workflows/ci.yml` | lint · test · prisma generate · build · DIRECT_URL pooler guard |
| `fitora` | `.github/workflows/ci.yml` | lint · typecheck · test · build · i18n parity |
| `admin-fitora` | `.github/workflows/ci.yml` | lint · typecheck · build |

The root file is retained as a signpost only and can be deleted once the per-repo workflows have run green.

### Fixed in this pass

| ID | Item | Note |
|---|---|---|
| A3 | Rate limiter fail-open | Split into `authRateLimit` (fail-open) and `credentialsRateLimit` (fail-closed, 503). Applied to login/register/verify/reset; `/auth/refresh` and `/oauth-session` deliberately stay fail-open so a Redis blip cannot sign everyone out. Covered by `rateLimit.middleware.test.ts`. |
| B2 | i18n parity | `en.json` and `ms.json` now at exact parity (1207 keys). The four mismatched keys turned out to be dead — `nav.trackHint`, `nav.messages`, `accountScreen.bodyStats`, `nav.chat` were referenced by nothing — so they were deleted rather than translated. CI now fails on any future drift. |
| D5 | `.env.production.example` | `DIRECT_URL` guidance was actively wrong: it recommended `db.<ref>.supabase.co:5432`, which is IPv6-only and unreachable from Railway. Replaced with the session-mode pooler on port 5432, plus a three-mode connection table. |

### New findings not in the original audit

**N1. `DIRECT_URL` pointed at the transaction pooler [High] — ✅ FIXED.** `.env.production` set the migration URL to `:6543?pgbouncer=true`. `prisma migrate deploy` needs advisory locks and prepared statements, which transaction mode cannot hold — the symptom is a silent hang, not an error, and it stalled a live Railway deploy. `scripts/ensure-db-env.mjs` now rejects a transaction-pooler migration URL with an actionable message, and CI asserts the guard works.

**N2. Three divergent API URLs across apps [Medium] — ✅ FIXED.** `api-ts-prisma/.env.production` (`APP_URL`), `frontend-fitora/.env.production` and `admin-fitora/.env.production` each pointed at a *different* Railway host. All consolidated to `https://api-fitora-prod.up.railway.app`.

**N3. Refresh token persisted to `localStorage` [High] — 🔴 OPEN.** The API correctly sets an httpOnly / `Secure` / `SameSite=None` refresh cookie, but also returns the token in the JSON body, which `lib/auth/refresh-token-hint.ts` writes to `localStorage`. Any XSS in the frontend therefore yields a 7-day rolling refresh token — full account takeover surviving logout. Likely a deliberate workaround for Safari/ITP blocking cross-site cookies (Vercel → Railway). **The durable fix is same-site deployment (proxy the API under the frontend domain), not the localStorage fallback.** Needs a product decision; not changed unilaterally.

**N4. Dead unauthenticated proxy route [Medium] — 🟡 IDENTIFIED.** `frontend-fitora/app/api/proxy/[...path]/route.ts` forwards any method to `API_PROXY_TARGET` with all inbound headers, no auth check and no allowlist. Nothing references it and the env var is unset, so it currently 500s — but setting one variable turns it into an open relay. It also drops upstream `Set-Cookie`, so it would break auth if enabled. Verified unreferenced; recommended for deletion.

**N6. Run timer counted interval ticks, not wall-clock time [Critical] — ✅ FIXED.** `tracking/page.tsx` incremented `seconds` once per `setInterval` tick and had no timestamp anywhere in the file. Mobile browsers throttle background timers to roughly once a minute and iOS Safari suspends them outright, so a 30-minute run with the screen locked could record well under a minute. Because `seconds` feeds duration, pace (`seconds / 60 / distance`), calories (`estimateActivityCalories`) **and** the value persisted with the activity (`sec: String(seconds)`), every one of those was wrong whenever the screen was not continuously on — silently, and only on real devices.

Elapsed time now comes from banked timestamps in `lib/fitora/tracking-elapsed.ts` (12 unit tests, including an explicit "sampling rate must not change the result" regression). The interval only refreshes the display, and returning to the tab re-syncs immediately. Pause/resume and the finish→resume round trip preserve accumulated time; backwards clock jumps are clamped rather than subtracted.

**N7. Screen wake lock was never re-acquired [High] — ✅ FIXED.** The lock was requested once on entering `running`. Per the Screen Wake Lock spec the browser releases it whenever the document becomes hidden — glancing at another app is enough — and nothing re-requested it. This compounded N6: lock released → screen slept → timer throttled → run data corrupted. A `visibilitychange` listener now re-acquires on every return to visibility, and the sentinel's own `release` event clears the stale handle.

**N8. i18n was far less complete than key count suggested [High] — ✅ FIXED.** 1207 translated keys masked the fact that `auth-sheet.tsx` — the sign-up / sign-in / password-reset surface, i.e. the app's front door — was almost entirely hardcoded English: "Get Started", "Sign In", "Join thousands shaping their future.", "Forgot password?", "Reset your password", "Check your inbox", every form placeholder, and the terms-and-privacy consent line. A Malay user met an English wall before reaching any translated screen. This was the unfinished half of B2.

Also fixed in the same pass: 24 hardcoded English `aria-label`s across post cards, navigation, profile tabs and dialogs (Malay screen-reader users heard English), 5 English template-literal aria-labels, 3 `title` attributes, the post composer's "Add a comment..." placeholder, and 4 untranslated map popups in `run-map.tsx`.

New namespaces: `authSheet` (29 keys) and `mapPopup` (3); the existing but under-used `a11y` namespace grew from 3 keys to 30. Locale parity is now 1267 = 1267 and CI fails on drift.

**N3. Refresh token in `localStorage` [High] — 🟡 MITIGATED, durable fix staged.** The decisive discovery was that **the frontend shipped with no Content-Security-Policy at all**. The API sets strict headers via `hono/secure-headers`, but those only cover its own JSON responses — the HTML Vercel serves had none.

The token is only reachable through XSS, so a CSP now ships on both web apps. `script-src` still needs `'unsafe-inline'` (App Router hydration, no nonce plumbing), so this does not stop injected inline script. The directive doing the work is `connect-src`: script that runs can no longer post the token to an attacker-controlled host. `object-src`, `base-uri`, `form-action` and `frame-ancestors` close further classes.

The durable fix is same-site routing, and most of the plumbing already existed — `next.config.mjs` carries a `/api/v1/:path*` rewrite that is simply bypassed because `NEXT_PUBLIC_API_URL` is absolute. `.env` even holds a commented-out `# NEXT_PUBLIC_API_URL=/api/proxy` from an earlier attempt. Written up as an ordered, verifiable plan in [`SAME_SITE_API.md`](./SAME_SITE_API.md) rather than flipped blind: it reroutes every API call in the product, and no local test can stand in for a live frontend talking to a live API.

Also fixed while in there: the rewrite's fallback destination was `https://api-fitora.up.railway.app`, one of the retired hosts.

**N4. Dead proxy route — ✅ DELETED.** `app/api/proxy/[...path]/route.ts` is gone. The tension previously recorded here — "is it dead code or the seed of the same-site fix?" — dissolved on inspection: the correct implementation is the Next.js rewrite that already exists in config, and the route handler dropped upstream `Set-Cookie`, so it could never have carried an auth flow.

**N9 revisited — admin document access granted deliberately.** The owner-only stopgap has been replaced: `assertCanAccessDocumentOwner(actorType, actorUserId, documentUserId)` now allows `ADMIN` / `SUPER_ADMIN`, both call sites pass the actor's role, and cache invalidation targets the document *owner* rather than the actor. Noted for later: the routes live under `/me/documents/*`, so an admin reaches another user's document through a "my documents" path — worth explicit `/admin/*` routes if the backoffice grows a document browser.

**Local footgun worth recording.** `tsconfig.json` includes `.next/dev/types/**/*.ts`, which is `next dev` output. A stale entry there — left by a dev server that ran before a file was deleted — fails `next build` with a type error about a module that no longer exists. `rm -rf .next/dev` clears it. CI never hits this (clean checkout, no `.next`), which is exactly why it is easy to lose time to locally.

**N12. One realtime channel per feed card [Medium] — ✅ FIXED.** `post-card.tsx` opened `supabase.channel(\`post:${id}\`)` in an ungated effect, and the feed is not virtualised (`@tanstack/react-virtual` is used only in chat). With `FEED_PAGE_SIZE = 10` and infinite scroll, every card ever scrolled past kept its own channel: 50 open after five pages, 100 after ten, from a single tab. Supabase caps concurrent channels per client and each subscribe is a round-trip.

The effect is now gated on an `IntersectionObserver` with one viewport of margin, so only cards near the screen hold a channel. `expanded` also moved out of the dependency array into a ref — it was tearing the channel down and re-subscribing on every comment toggle, even though the handlers already guarded on it.

**N9. Dead authorization helper — ✅ RESOLVED (not as originally framed).** `assertCanAccessDocumentOwner` allowed `ADMIN` / `SUPER_ADMIN`, but both real call sites did their own **owner-only** inline check. Wiring the helper in as written would have *widened* access, handing the backoffice blanket read/delete over profile pictures and user uploads — a product decision, not a refactor. The helper now matches what ships (owner-only), both call sites delegate to it, and its test asserts the real rule instead of an imaginary one. Add the role branch deliberately if admin access is ever wanted.

**N13. Claimed distance was never checked against the submitted track [Medium] — ✅ FIXED.** N11 rejects impossible numbers; this rejects numbers the accompanying GPS trace does not support. `helpers/routeGeometry.ts` measures the submitted path server-side, and a claim more than 3× that length is refused. The tolerance is generous because the client downsamples to 150 points before sending, which cuts corners and under-reports. The check abstains when no usable path is present — absent geometry means "cannot measure", and rejecting outright would rule out non-GPS entry.

Worth stating plainly: this stops cheap forgery (a big number with an empty or stubbed path). Anyone willing to synthesise a plausible track can still fabricate a run, and no server-side check can tell a well-formed forgery from a real trace.

**B1 — partially closed.** `@testing-library/react` is now installed and `tracking-session.test.tsx` exercises the tracking screen as a component, covering restore-on-mount and persist-on-unmount — the wiring that pure unit tests cannot reach, and precisely where N6, N7 and N10 hid. Verified with a mutation: breaking the restore effect fails 5 of the 7 tests. Full browser-level E2E (`@playwright/test`) is still absent and still needs a running API to be meaningful.

**N11. Leaderboard accepted any distance a client claimed [High] — ✅ FIXED.** `createActivityBodySchema` took `distance: z.number().positive()` with no ceiling and no cross-checks, and `createActivity` wrote it straight to the DB after a role check. `leaderboard.service.ts` then runs `SUM(act.distance_km)` over those rows, so a single `POST /api/v1/activities` with `distance: 999999` took first place. `endedAt > startedAt` was never checked either, nor `duration` against the wall-clock window, nor any upper bound on duration, calories, elevation, pace or speed. Only `route` had a limit (500 KB).

Now bounded on every numeric field, plus three cross-field checks: `endedAt` must follow `startedAt`, `startedAt` cannot be in the future beyond clock-skew tolerance, and moving time cannot exceed the elapsed window it sits inside. The check that actually protects the leaderboard is a per-sport average-speed ceiling — 20 km/h walking and hiking, 45 running, 120 cycling — set well clear of real results (the marathon world record averages ~21 km/h) so genuine sessions are never rejected.

`PATCH /activities/:id` shares the same guards; it is `.partial()`, so each cross-check runs only when the fields it needs are present.

One deliberate exemption: sessions under 50 m skip the speed-ratio check. The client can save from 10 m (`MIN_TRACK_SAVE_DISTANCE_KM`), where one noisy second computes to 36 km/h and would wrongly fail the walking ceiling. A sub-50 m activity cannot move a leaderboard, and the absolute ceilings still apply. Covered by `activities.validation.test.ts` (31 tests), including that a tiny distance cannot be used to smuggle a large one.

`weeklyStats` is read-only and derived from the same rows, so `POST`/`PATCH /activities` is the complete write surface.

**N10. Tracking session was destroyed by navigation [Critical] — ✅ FIXED.** Every piece of session state lived in component state, so leaving `/tracking` unmounted the page and discarded the run. Returning mid-workout showed a fresh 00:00. Sessions now persist to `localStorage` (`lib/fitora/tracking-session-store.ts`, 30 unit tests) and restore on mount.

Three interactions had to be handled or the fix would have made things worse:

- **Restore is always paused, never running.** `watchPosition` only fires while the page is alive, so nothing is recorded during the gap. Auto-resuming the clock would accrue minutes with no matching distance and corrupt pace and calories.
- **The GPS filter must be reset on restore.** `MAX_JUMP_M` is 55 m and `evaluateGpsSample` does not advance its state on rejection, so a stale `lastAccepted` from before the gap would reject every subsequent sample *forever* — tracking would be permanently dead after a resume.
- **Distance is now accumulated from accepted deltas, not measured from the path.** `pathDistanceKm(trackedPath)` would bill the straight line spanning wherever the user travelled while the app was closed. Accepted deltas are capped at 55 m each, so a gap can never enter the total. The first fix of a resumed leg adds zero distance and appends rather than replacing — the old branch reset the whole path to a single point, which would have wiped the restored run.

Saving an activity now clears the stored session, so returning to `/tracking` cannot resurrect a completed run.

**Scope limit worth recording:** this makes a session *survivable*, not *background-recording*. Strava is a native app holding an OS-level background-location permission; the web platform has no equivalent, and no service worker or background API substitutes for it. Distance and GPS points during a gap are unrecoverable by design.

**N9. Dead authorization helper [Low] — 🟡 IDENTIFIED.** `helpers/resourceAccess.ts` exports `assertCanAccessDocumentOwner`, which has its own test file but is called from nowhere. Document access is actually enforced inline at `documents.service.ts:147`, so there is no IDOR — but the test passes against code that never runs in production, which is worse than no test. Either wire the helper in or delete both files.

**N5. C1 severity was overstated.** The admin edge middleware does only check cookie existence, but the admin API enforces `authorize('ADMIN','SUPER_ADMIN')` server-side and `AdminGuard` re-checks role client-side. This is a UX flash, not a data exposure. Downgrade **High → Low**.

### Still open

- **B1** — still zero E2E/component tests; `@playwright/test` still not installed. Unit coverage improved: API 96 tests / 15 files (was 43/12), frontend 78 / 9 (was 27/6). The gap is still browser-level flows — nothing exercises the tracking screen end to end, which is how N6 and N7 survived this long.
- **N3** — refresh token storage (above); needs a decision.
- **A4** — `EMAIL_OTP_PEPPER` still falls back to `SUPABASE_SERVICE_KEY`, though it is now set explicitly in `.env.production` and boot-warns when absent.
- **A7** — `savePushSubscription` cleanup `findMany` still has no `take`.
- **A11** — OTEL still off.
- **C4 / D2** — admin still duplicates the frontend HTTP client and auth store; no root workspace. See [`MONOREPO_MIGRATION.md`](./MONOREPO_MIGRATION.md).

---

## Refresh — 2026-08-03

Re-verified every finding below against current code (no git history available to diff against, so each item was re-read directly). Of the 23 tracked findings, **9 are now fixed**, **6 are partially fixed**, and **8 remain fully open**. Status tags (`✅ FIXED`, `🟡 PARTIAL`, `🔴 OPEN`) are inline on each finding below; line numbers were updated where code has shifted.

**Still open and highest priority:** A2 (trainer payment self-activation — still Critical, still a no-op), B1 (still zero E2E/component/hook tests, `@playwright/test` still not installed), C1 (admin edge middleware still only checks cookie existence, not role), D2 (still no root workspace).

---

## Executive summary — top 8 issues

1. **Trainer payment is a no-op** — any verified user can self-activate as TRAINER for free (`api-ts-prisma/src/services/trainer.service.ts` `activateTrainerAccount`). **Critical.**
2. **Zero E2E / integration test coverage** — auth, feed, chat and GPS ingestion untested end-to-end (`frontend-fitora/vitest.config.ts`, `api-ts-prisma` has only 10 pure unit tests). **Critical.**
3. **Production CORS almost certainly omits admin origin** — `FRONTEND_URL.split(',')` requires explicit list; example shows one URL (`api-ts-prisma/src/app.ts`, `api-ts-prisma/.env.production.example`). **Critical.**
4. **Admin edge middleware doesn't verify role** — refresh-cookie-only gate lets any authenticated user load admin shell (`admin-fitora/src/middleware.ts`). **High.**
5. **Rate limiter fails open + no per-user Gemini limit** — Redis outage or Torabot spam has no ceiling (`api-ts-prisma/src/middleware/rateLimit.middleware.ts`, `torabot.routes.ts`). **High.**
6. **Unbounded follower fan-out on every post write** — O(followers) Redis SCAN per post (`api-ts-prisma/src/services/cacheInvalidation.service.ts`). **High.**
7. **i18n regressions on hot paths** — hardcoded English in auth sheet, offline page, http-client toasts breaks Malay UX (`frontend-fitora/lib/api/http-client.ts`, `components/fitora/auth-sheet.tsx`). **High.**
8. **API CI skips `pnpm test`** — pre-deploy pipeline for Railway has no test gate (`.github/workflows/ci.yml`). **High.**

---

## Findings by package

### A. Backend (`api-ts-prisma/`)

Stack: Hono 4.12, Prisma 7.7, Zod 4.3, Pino 10.3, Vitest 4.1, `@google/genai` 1.50. Deployed to Railway.

#### A1. Architecture — layers are clean **(no action)** — 🟡 middleware order changed

`routes → middleware → controller → service → Prisma/Redis` is consistently followed. Controllers contain zero `prisma.` calls. `AppError` + envelope + Zod validators applied at router level. Shell services (`*-shell.service.ts`) correctly restricted to read-only BFF aggregates. Global middleware order in `src/app.ts` (`requestId → httpLogger → secureHeaders → CORS → apiRateLimit → idempotency → errorHandler`) is correct.

Minor: `/health` in `src/routes/index.ts:40-62` touches `prisma` directly — acceptable for probes, not a refactor target.

> 2026-08-03: middleware chain in `src/app.ts` is now `requestId(25) → shutdown-check(26-34) → secureHeaders(35-63) → compress(64) → httpLogger(65) → cors(73-78) → apiRateLimit(80) → idempotency(81)`, with `errorHandler` registered via `app.onError` at line 19 rather than last in the chain. Still coherent, no regression. `/health` still direct-touches Prisma/Redis, unchanged.

#### A2. Security — Trainer payment stub **[Critical]** — ✅ FIXED (see 2026-08-18 refresh; the 🔴 below is stale)

`src/services/trainer.service.ts` `activateTrainerAccount` (lines 155-203) plus `src/routes/trainer.routes.ts:15` (`trainer.post('/me/payment', ctrl.payment)`) mark any caller as `APPROVED` + `TRAINER` in a `$transaction`. No gateway, no webhook, no idempotency proof of external payment.

**Recommendation:** Gate behind `TRAINER_PAYMENTS_ENABLED=false` in `env.ts`. Endpoint returns `501 NOT_IMPLEMENTED` until real payment integration lands.

> 2026-08-03: Still unfixed. `activateTrainerAccount` (`trainer.service.ts:156-199`) still flips profile to APPROVED + user type TRAINER inside a `$transaction` (183-196); the code comment literally reads "Simulated payment success". `trainer.routes.ts:15` still wires `POST /me/payment` straight to it. Highest-priority open item.

#### A3. Security — Rate limiter fails open + no FitBot per-user cap **[High]** — ✅ FIXED (2026-08-18)

`src/middleware/rateLimit.middleware.ts:31-34` — if Redis errors, request proceeds. `getIdentifier` (lines 7-8) uses IP only (`x-forwarded-for` split), falling back to shared `"unknown"` bucket.

`src/routes/torabot.routes.ts` uses global `apiRateLimit` (300 req / 15 min / IP). No per-`userId` limiter on the Gemini path.

**Recommendation:** New `torabotRateLimit` keyed on `userId` (e.g. 20/hour). Consider fail-closed on Redis errors for auth + payment routes only (keep others fail-open for availability).

> 2026-08-03: Per-user limiter shipped — `torabotRateLimit` (`rateLimit.middleware.ts:72-75`) keyed on `userIdentifier` (18-21), applied in `torabot.routes.ts:12` after `authenticate`. That half is fixed. Redis fail-open is unchanged: `rateLimit.middleware.ts:53-56` still `catch → next()`, and `ipIdentifier` (10-11) still falls back to a shared `'unknown'` bucket.

#### A4. Security — `EMAIL_OTP_PEPPER` reuses service key **[Medium]** — 🔴 OPEN

`src/redis/emailVerifyOtp.ts:12-14` — `env.EMAIL_OTP_PEPPER || env.SUPABASE_SERVICE_KEY`. Rotating the Supabase service key invalidates all pending OTPs.

**Recommendation:** Require explicit `EMAIL_OTP_PEPPER` in production; log a warning at boot if unset.

> 2026-08-03: Unchanged. `emailVerifyOtp.ts:13` still `env.EMAIL_OTP_PEPPER || env.SUPABASE_SERVICE_KEY`.

#### A5. Performance — Unbounded follower fan-out **[High]** — ✅ FIXED

`src/services/cacheInvalidation.service.ts:37-47` fetches all followers of the author on every post/engagement write, then iterates a Redis invalidation across each user's feed key. Popular accounts → O(followers) hot path.

**Recommendation:** Invalidate author + a global `feed:public:*` key only. Move per-follower invalidation to an async queue (Upstash QStash or a `p-limit`-bounded worker) with dedupe.

> 2026-08-03: Fixed. `cacheInvalidation.service.ts:48-73` now caps fan-out at `FOLLOWER_INVALIDATION_MAX = 200` (`take: FOLLOWER_INVALIDATION_MAX + 1`, line 59), logs when capped, and falls back to TTL/public-feed flush beyond the cap.

#### A6. Performance — Multi-step message write not transactional **[Medium]** — ✅ FIXED

`src/services/messages.service.ts:432-448` creates message → bumps last-read → broadcasts → fans-out to notification pipeline. Partial failure leaves DB / read state / notifications inconsistent.

**Recommendation:** Wrap DB writes in `$transaction`. Keep broadcast/notification outside (they're fail-open).

> 2026-08-03: Fixed. `messages.service.ts:440-458` now wraps message create + `last_read_at` bump in one `db.$transaction`. Broadcast/notification fan-out (459-463) intentionally stays outside per an explicit code comment (432-439) documenting the fail-open tradeoff.

#### A7. Performance — Push subscription queries unbounded **[Medium]** — 🟡 PARTIAL

`src/services/push/push.service.ts:66-69, 102-104` — `findMany` on `pushSubscription` without `take`. A user with many devices/tabs balloons memory + web-push fanout.

**Recommendation:** Cap at `take: 25` per user; drop oldest on new subscribe (LRU by `updatedAt`).

> 2026-08-03: Half fixed. `sendWebPushToUser`'s `findMany` now has `take: 25` (`push.service.ts:108-112`). The stale-subscription cleanup `findMany` in `savePushSubscription` (66-69) still has no `take` limit.

#### A8. Schema — Unbounded `Text` on trainer + chatbot fields **[Medium]** — ✅ FIXED

`prisma/schema.prisma:387-394, 501-508` — `bio`, `tagline`, chatbot `content` are Postgres `text` with no length constraint at DB layer. Zod caps at API but admin SQL / future scripts bypass this.

**Recommendation:** `@db.VarChar(500)` on `tagline`, `bio`, `gymName`, `area`; `@db.VarChar(8000)` on chatbot `content`. One migration.

> 2026-08-03: Fixed. `schema.prisma`: `ChatbotMessage.content` → `@db.VarChar(8000)` (line 394); `TrainerProfile.tagline` → `@db.VarChar(200)` (503), `.bio` → `@db.VarChar(1000)` (505), both with rationale comments. Note: unrelated `Profile.bio` (line 131) is still unbounded `@db.Text` — not part of the original finding, but worth a follow-up ticket.

#### A9. Config — Pool sizing keyed to Render, Gemini keys bypass env **[Medium]** — ✅ FIXED

`src/config/db.ts:59-61` — `defaultMax = process.env.RENDER === 'true' ? 5 : 10`. On Railway, default 10 may exceed Supabase pooler `connection_limit` unless `PG_POOL_MAX` is set.

`src/services/torabot.service.ts:15-18` — Gemini keys read via `process.env.GOOGLE_GENERATIVE_AI_API_KEY` outside Zod schema; typos fail silently into template mode.

**Recommendation:** Drop `RENDER` branch (Render is no longer used); add `GOOGLE_GENERATIVE_AI_API_KEY` / `GEMINI_MODEL` to Zod `env.ts` as optional with logged status at boot.

> 2026-08-03: Fixed. `db.ts` no longer references `process.env.RENDER` anywhere; pool sizing is now `env.PG_POOL_MAX ?? 10` with Supabase-based SSL branching. `torabot.service.ts:14-18` reads Gemini keys via `env.GOOGLE_GENERATIVE_AI_API_KEY` / `env.GEMINI_API_KEY`, both now defined in the Zod schema (`env.ts:120,122,124`).

#### A10. Testing / CI — API CI skips `pnpm test` **[High]** — ✅ FIXED (but see 2026-08-18: the workflow it was fixed in never ran)

`.github/workflows/ci.yml:52-56` runs lint + build only for the API job. Frontend job (lines 116-126) runs lint + typecheck + test + build. Ten API test files exist (`*.test.ts`), none for critical flows (auth login, activity ingest, trainer payment).

`.github/workflows/ci.yml:3-7` — branch filter is `main`/`master`. If Railway deploys from `dev`, CI never gates the deploy.

**Recommendation:** Add `pnpm test` to API job; extend triggers to `dev`. Two integration tests as a starter: `auth login happy path`, `activity create with GPS payload`.

> 2026-08-03: Fixed. `.github/workflows/ci.yml`: API job now runs `pnpm test` (line 56); branch triggers include `dev` (lines 5, 7). A `frontend-fitora` job (93-129) runs lint+typecheck+test+build. Note: a separate legacy `frontend` job (61-92) still only does lint+build — looks like a stale/duplicate job worth deleting, not the same app referenced in the original finding.

#### A11. Observability — OTEL wired but off **[Low]** — 🔴 OPEN

`src/config/tracing.ts:11-12` — no-ops when `env.OTEL_ENABLED=false` (default). Structured Pino logging with `requestId` correlation is already in place (`src/middleware/httpLogger.middleware.ts:6-8, 17-35`). Enable when OTLP endpoint is provisioned.

> 2026-08-03: Unchanged. `tracing.ts:12` still no-ops when `!env.OTEL_ENABLED`; Pino/requestId logging still matches original description.

---

### B. Frontend PWA (`frontend-fitora/`)

Stack: Next.js 16.2.4, React 19.2.5, TanStack Query 5.100, next-intl 4.11, Zustand 5.0.12, Serwist 9.5.11.

#### B1. Testing — No E2E, unit tests cover math only **[Critical]** — 🔴 OPEN

`vitest.config.ts` — 5 test files (GPS filter, BMI, activity math, utils). No component / hook / integration tests. `@playwright/test` not installed. Auth flow (login, OAuth callback, 401 refresh), feed, chat, GPS untested.

**Recommendation:** Install `@playwright/test`; add 4 smoke tests: sign in, feed loads, chat sends message, tracker starts/stops. Add Vitest hook test for `http-client` refresh dedup.

> 2026-08-03: Still open. Now 6 unit test files (added `lib/i18n/http-client-messages.test.ts`, testing the new i18n toast helper — see B2), but still zero component/hook/integration/E2E tests. `@playwright/test` still absent from `package.json`; `vitest.config.ts` excludes an `e2e` dir that doesn't exist yet.

#### B2. i18n — Hardcoded English breaks Malay UX **[High]** — 🟡 PARTIAL

Grep hits:
- `lib/api/http-client.ts:110, 202-210` — session expired / network error toast copy in English
- `components/fitora/auth-sheet.tsx:447-902` — inline English strings, ARIA labels
- `components/fitora/explore-full.tsx:356-363` — follow success/error
- `components/fitora/auth-callback-content.tsx:246-353` — session toasts
- `app/[locale]/verify-email/verify-email-client.tsx:38-63` — validation toasts
- `lib/formatters/dayjs.ts:1-2` — "Just now"/"Baru sahaja" inline instead of via messages
- `app/offline/page.tsx:13-24` — full page copy, and file lives outside `[locale]`

Feed, dashboard, log-food correctly use `useTranslations()` — inconsistency is the issue.

**Recommendation:** Route all http-client toasts through `translate-api-error.ts`. Move `app/offline/page.tsx` into `app/[locale]/offline/page.tsx` (update SW precache path). Extract inline copy from auth-sheet into `messages/en.json` + `ms.json`.

#### B3. Architecture — Monolithic client pages **[High]**

- `app/[locale]/(app)/chat/[roomId]/page.tsx` ≈ 2,481 lines, `"use client"` top-of-file
- `components/fitora/post-card.tsx` ≈ 2,347 lines
- `app/[locale]/(app)/log-food/page.tsx` ≈ 950 lines

Contrast good pattern: `app/[locale]/page.tsx:13-14` and `profile/[username]/page.tsx:1-3` — thin server page + `*-client.tsx`.

**Recommendation:** Extract chat and post-card into server wrappers + `*-client.tsx` + hooks. Split post-card into `post-card-header`, `post-card-media`, `post-card-engagement`, `post-card-comments`.

#### B4. Next.js 16 — Client-bound API modules **[Medium]**

`lib/api/http-client.ts:1` is `"use client"` (Axios + auth store + toasts). 10 of 13 `lib/api/*` modules import it and inherit the client boundary. Cache mutation helpers (`feed-api.ts:392-520`) live in the same file.

**Recommendation:** Split `lib/api/{domain}-api.ts` (pure HTTP) from `lib/api/{domain}-cache.ts` (client cache patches). Enables future RSC data fetch via a shared HTTP core.

#### B5. Next.js 16 — Missing streaming boundaries **[Medium]**

Zero `loading.tsx` files. Streaming relies on ad-hoc `<Suspense>` inside client components. `export const dynamic = "force-dynamic"` on `app/[locale]/(app)/feed/page.tsx:35` is ineffective (file is `"use client"`).

**Recommendation:** Add `loading.tsx` skeletons for `(app)/feed`, `(app)/chat`, `(app)/dashboard`, `(app)/tracking`. Remove `force-dynamic` misuse.

#### B6. HTTP client — 401 refresh looks correct **(no action)**

`lib/api/http-client.ts:46-65` dedup via `refreshPromise`, `28-31` no-refresh code list, `108-129` debounced logout, `148-157` single retry flag. Confirmed no regression from earlier fix.

#### B7. PWA — Offline page outside `[locale]` **[Medium]**

`app/offline/page.tsx:10-26` — hardcoded English, not under next-intl. `sw.ts` precaches this at `/offline`.

**Recommendation:** Move to `app/[locale]/offline/page.tsx` + read locale from cookie in a small root `app/offline/page.tsx` that redirects, or precache both locales. Simplest: read cookie in root offline page and render translated content client-side.

#### B8. UI — Design tokens solid, minor drift **[Low]**

`globals.css:13-21, 86-100` centralizes Facebook palette. Drift:
- `components/fitora/notification-unread-badge.tsx:45` — `bg-[#ff2d55]` instead of `destructive`
- `post-card.tsx:2207` — WhatsApp `#25D366` (brand-mandated, keep)

**Recommendation:** Replace ff2d55 with `bg-destructive`.

#### B9. UI — Hardcoded aria-labels **[Medium]**

`components/fitora/theme-toggle.tsx:26` `aria-label="Toggle theme"`; `auth-sheet.tsx:80-97` `aria-label="Authentication" / "Close"`.

**Recommendation:** Route through `useTranslations("a11y")`.

#### B10. Performance — Broad cache invalidation on identity sync **[Low]**

`syncViewerIdentityAcrossAppCaches` in `lib/api/feed-api.ts:509-520` invalidates ~12 query prefixes after a profile edit. Correct but causes refetch bursts.

**Recommendation:** Narrow to feed + profile-related keys only.

---

### C. Admin (`admin-fitora/`)

Recently trimmed (icons/images cleanup). 2 routes (`/dashboard`, `/users`), ~49 `src/` files.

#### C1. Auth — Edge middleware doesn't verify role **[High]**

`src/middleware.ts:10-18` only checks refresh cookie existence. Any authenticated Fitora athlete's cookie passes the gate.

**Recommendation:** Decode Supabase access-token JWT in middleware and reject non-ADMIN/SUPER_ADMIN before rendering. Fallback: proxy to a server route that reads the httpOnly cookie and checks role via `/auth/me`.

#### C2. Auth — `AdminGuard` skips `/auth/me` when persisted user looks like admin **[High]**

`src/layout/admin-guard.tsx:39-46` — if `authStore.user.type` is admin-like, `me()` is never called. Demoted admin retains UI access until manual refresh; tampered `sessionStorage` can also cause a UI flash.

**Recommendation:** Always call `authService.me()` in `bootstrap()` before `setSessionReady(true)`; drop the "skip if persisted" branch.

#### C3. Auth — Non-admin login leaves refresh cookie set **[Medium]**

`src/app/login/page.tsx:30-32` rejects non-admin client-side but never calls `authService.logout()`. Backend `login` handler always sets `refreshToken` cookie.

**Recommendation:** On non-admin role detection, `await authService.logout()` before showing the error toast.

#### C4. Duplication — Own HTTP client + auth store **[Medium]**

`src/services/http-client.ts` and `src/context/auth-store.ts` are simplified duplicates of the frontend versions. Missing hardening:
- No `HARD_SESSION_RESET_DEBOUNCE_MS`
- No `FormData` Content-Type strip
- No `patchUser`, `hasPassword`, `setLoggedInCookie`
- `clearAuth()` doesn't reset TanStack Query cache

**Recommendation:** Extract shared `packages/http-client` and `packages/auth-store` after adding pnpm workspace (P5).

#### C5. Cleanup — Dead template code **[Low]**

- `src/components/ui/badge/Badge.tsx` — no imports
- `src/components/form/input/Checkbox.tsx` — no imports
- `src/components/ui/dropdown/DropdownItem.tsx` — no imports
- `src/app/globals.css` `.taskCheckbox` — no matching components
- Repo root `tail-admin-nextjs-ui-templates/` — 3 full template copies

**Recommendation:** Delete unused components + CSS. Move template copies out of repo (they were reference material, not shipped code).

---

### D. Cross-cutting

#### D1. Deployment — CORS almost certainly omits admin origin **[Critical]**

`api-ts-prisma/src/app.ts` builds CORS allow-list from `env.FRONTEND_URL.split(',')`. `.env.production.example:11` shows one URL. Deploying admin to a separate Vercel project without adding its origin to Railway `FRONTEND_URL` (comma-separated) means admin API calls fail with CORS in prod.

**Recommendation:** Update `.env.production.example` to explicitly list both origins comma-separated. Add a boot-time log of the parsed CORS allow-list.

#### D2. Monorepo — No root workspace **[High]**

No root `package.json`. `frontend-fitora/pnpm-workspace.yaml` only declares `packages: ["."]`. Each app has its own lockfile, ESLint config, tsconfig — 100% drift risk.

**Recommendation:** Add root `pnpm-workspace.yaml` listing `api-ts-prisma`, `frontend-fitora`, `admin-fitora`, `packages/*`. Extract `packages/http-client`, `packages/api-types`, `packages/eslint-config`. Full migration is P5.

#### D3. Contract — Envelope drift in clients **[Medium]**

Backend envelope (`api-ts-prisma/src/helpers/response.ts`) includes `meta`, `links`, `timestamp` on errors. Clients (`frontend-fitora/lib/types/api.ts`, `admin-fitora/src/types/api.ts`) omit `links` and error `timestamp`.

**Recommendation:** Add `links?: { next?: string; prev?: string; self?: string }` and `timestamp?: string` to shared `ApiResponse<T>` type after P5 workspace extract.

#### D4. Rules / docs — Admin treated as second-class **[Medium]**

- `.cursor/rules/fitora-project.mdc` quality gates list only API + frontend (missing admin `pnpm lint && pnpm build`)
- `.cursor/rules/api-contracts.mdc` globs `frontend-fitora/lib/api/**` only
- `docs/README.md` indexes API + frontend, omits admin
- `admin-fitora/README.md` references non-existent `src/hooks/`

**Recommendation:** Update rules + `docs/README.md` to include admin. Fix admin README.

#### D5. Env — `.env.production.example` uneven **[Medium]**

Admin has no `.env.production.example`; frontend does. Backend example is Railway-oriented but doesn't call out the admin CORS origin requirement (see D1).

---

## Enhancement roadmap

Execution order chosen so small safe wins land first and each phase unblocks the next.

### P0 — Deploy safety (1–2 hours)

| Item | Rationale | Effort | Risk |
|---|---|---|---|
| Gate `POST /me/payment` behind `TRAINER_PAYMENTS_ENABLED=false` → 501 | Removes free trainer self-activation | XS | Low — feature was non-functional anyway |
| Document multi-origin `FRONTEND_URL` in `.env.production.example` + add boot-time CORS log | Prevents silent admin CORS brick | XS | Low |
| Extend `.github/workflows/ci.yml` to trigger on `dev` branch | Railway deploys from `dev`; must gate | XS | Low |
| Add `pnpm test` step to API CI job | Restore test gate parity with frontend | XS | Low |

### P1 — Admin security (half day)

| Item | Rationale | Effort | Risk |
|---|---|---|---|
| Middleware decodes access-token JWT and rejects non-admin roles | Defense-in-depth; no UI flash | S | Low (fallback to redirect) |
| `AdminGuard` always calls `/auth/me` | Handles demotion + tampered storage | XS | Low |
| Non-admin login → `authService.logout()` before error toast | Clean session state | XS | Low |

### P2 — Backend abuse controls (half day)

| Item | Rationale | Effort | Risk |
|---|---|---|---|
| `torabotRateLimit` — Upstash sliding window, `userId` key, 20/hour | Gemini cost containment | S | Low |
| Add `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_MODEL` to Zod `env.ts` | Boot-time visibility | XS | Low |
| Bound follower fan-out — invalidate author + `feed:public` only, defer per-follower invalidation | Post write latency + Redis load | M | Medium (behavior change) |

### P3 — i18n sweep (1–2 days)

| Item | Rationale | Effort | Risk |
|---|---|---|---|
| Route http-client toasts through `translate-api-error` | Malay parity on hot path | S | Low |
| Move `app/offline/page.tsx` to `app/[locale]/offline/page.tsx` + update `sw.ts` precache | Offline PWA localized | S | Low |
| Extract auth-sheet, explore-full follow toasts, verify-email, auth-callback strings | Systematic Malay coverage | M | Low |
| ARIA labels via `useTranslations("a11y")` | Accessibility parity | S | Low |
| Fix `#ff2d55` token drift → `bg-destructive` | Design token discipline | XS | Low |

### P4 — Test infrastructure (2–3 days)

| Item | Rationale | Effort | Risk |
|---|---|---|---|
| Install `@playwright/test` in `frontend-fitora`; scaffold `e2e/` | E2E baseline | S | Low |
| Playwright smoke: sign-in, feed loads, chat sends, tracker start/stop | Regression net | M | Low |
| API integration tests: auth login happy + refresh; activity create with GPS payload | Coverage on critical flows | M | Low |
| Vitest hook test for `http-client` refresh dedup | Locks in earlier race-condition fix | S | Low |

### P5 — Monorepo consolidation (2–3 days)

| Item | Rationale | Effort | Risk |
|---|---|---|---|
| Root `pnpm-workspace.yaml`, root `package.json` with turbo/monorepo scripts | Foundation for shared packages | S | Medium (build path changes) |
| `packages/api-types` — export `ApiResponse<T>`, error codes, DTOs | Contract sync | M | Low |
| `packages/http-client` — shared Axios core, envelope handling, 401 refresh helper | Kill admin/frontend duplication | M | Medium |
| Migrate `admin-fitora` + `frontend-fitora` to consume packages | Realize the win | M | Medium |
| Shared `packages/eslint-config`, `packages/tsconfig` | Tooling drift kill | S | Low |

### P6 — Polish (2–3 days, optional)

| Item | Rationale | Effort | Risk |
|---|---|---|---|
| Decompose chat page + post-card into `*-client.tsx` + subcomponents | Bundle size, testability | L | Medium |
| Add `loading.tsx` for `(app)/feed`, `(app)/chat`, `(app)/dashboard`, `(app)/tracking` | App Router streaming | S | Low |
| Remove `export const dynamic = "force-dynamic"` from client feed page | Correctness | XS | Low |
| Schema `@db.VarChar` limits on trainer/chatbot fields (single migration) | DB-layer bounds | S | Low |
| Delete unused admin components (Badge, Checkbox, DropdownItem) + `.taskCheckbox` CSS | Smaller surface | XS | Low |
| Wrap `messages.service.ts` chat create in `$transaction` | Consistency on partial failures | S | Low |
| Cap push subscriptions at `take: 25` per user (LRU) | Memory + fan-out cap | S | Low |
| Move `tail-admin-nextjs-ui-templates/` out of repo | Repo cleanliness | XS | Low |

### Effort key
`XS` < 1h, `S` half day, `M` 1 day, `L` 2+ days.

---

## What NOT to touch (already correct)

### Backend

- Layered flow `routes → middleware → controller → service → Prisma/Redis` (all controllers, all services)
- `AppError` + global `errorHandler.middleware.ts` envelope mapping
- `authenticate + requireVerifiedEmail` applied at router level (messages, posts, activities, me)
- `Idempotency-Key` middleware on POST/PATCH/PUT (`src/middleware/idempotency.middleware.ts`)
- Keyset feed pagination + bounded `take` (`src/services/posts.service.ts`)
- `$transaction` on post + activity link (`posts.service.ts:647-676`)
- `CACHE_API_VERSION` prefix + fail-open cache (`src/helpers/cache.ts`)
- Realtime broadcast fail-open pattern (`messages.service.ts` `safeBroadcastToRoom`)
- GPS payload size cap in Zod (`activities.validation.ts:12-15`)
- Railway `preDeployCommand = pnpm run db:migrate:deploy` (`railway.toml`)
- Env fail-fast at boot (`src/config/env.ts:112-116`)
- Structured Pino logging with `requestId` correlation
- Prisma 7 adapter setup (`PrismaPg` + `pg` pool)

### Frontend

- 401 refresh dedup + inhibit + debounced logout (`lib/api/http-client.ts:46-65, 108-161`)
- Single Zustand auth store; access token not persisted (`lib/stores/auth-store.ts:76-79`)
- Shell prefetch → seed caches → child hooks (`hooks/use-feed-shell.ts`, `lib/prefetch/`)
- TanStack Query defaults (`staleTime: 5m`, `gcTime: 1h`, no window-focus refetch)
- Serwist API = `NetworkOnly`; document offline fallback (`app/sw.ts:60-76`)
- Dynamic imports for Leaflet, Recharts, Framer, Three (all `*-dynamic.tsx`)
- Design tokens in `globals.css:6-145`
- Supabase image strategy (`unoptimized` + direct URLs)
- Server/client split on landing + public profile
- Web push SW handlers + client sync (`app/sw.ts:16-53`, `lib/pwa/web-push-sync.ts`)
- No Pages Router, no duplicate Axios instances

### Admin

- Backend authz `authorize('ADMIN', 'SUPER_ADMIN')` at router level (`admin.routes.ts:18`)
- Login role gate + role enum (`admin-fitora/src/enums/user.ts`)
- SUPER_ADMIN-only role change UI (`(backoffice)/users/page.tsx`)
- API prefix rewrite `/api/` → `/api/v1/`
- No secrets in `NEXT_PUBLIC_*`

---

## Approval checkpoint

**Awaiting green light on P0–P6.** Suggested minimum for this pass: **P0 + P1 + P2** (deploy safety + admin security + backend abuse). P3–P6 can be scheduled as follow-ups.
