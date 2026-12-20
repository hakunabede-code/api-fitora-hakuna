# Backend architecture — FITORA API

Hono REST API (`api-ts-prisma/`): stack, middleware, routes, auth, Prisma schema, and response contract.

**Frontend architecture:** [`../../frontend-fitora/docs/ARCHITECTURE.md`](../../frontend-fitora/docs/ARCHITECTURE.md)  
**Standards:** [`AI_STANDARDS.md`](./AI_STANDARDS.md) §2 · **Agent entry:** [`../AGENTS.md`](../AGENTS.md)  
**API base path:** `{APP_URL}/api/v1`

---

## Table of contents

1. [Libraries](#1-libraries)
2. [Folder structure](#2-folder-structure)
3. [Global middleware order](#3-global-middleware-order)
4. [API routes](#4-api-routes)
5. [Authentication](#5-authentication)
6. [Prisma schema summary](#6-prisma-schema-summary)
7. [Response envelope](#7-response-envelope)
8. [Environment variables](#8-environment-variables)
9. [Related docs](#9-related-docs)

---

## 1. Libraries

Source: `package.json`.

| Dependency | Purpose |
|------------|---------|
| `hono` | HTTP app and routing |
| `@hono/node-server` | Node adapter (`serve`, `serveStatic`) |
| `@hono/zod-validator` | Zod validation helpers (used with custom `validateZod` middleware) |
| `hono/cors`, `hono/secure-headers` | CORS + security headers |
| `pino` | Structured logging; `httpLogger` middleware wraps requests |
| `@prisma/client` + `prisma` | ORM, migrations, `schema.prisma` |
| `pg` + `@prisma/adapter-pg` | PostgreSQL driver for Prisma |
| `zod` | Request validation |
| `@supabase/supabase-js` | Verify JWTs (`supabase.auth.getUser`), admin usage |
| `@upstash/redis` + `@upstash/ratelimit` | Redis: rate limits, token blacklist, OTP, etc. |
| Upload middleware + `file-type` | Multipart uploads (documents / avatars), MIME sniffing |
| `resend` | Transactional email |
| OpenAPI spec | `src/docs/openapiSpec.ts` — docs route when `API_DOCS_ENABLED` |
| `dotenv` | Loaded early + Zod-validated `src/config/env.ts` |

**Entry:** `src/server.ts` → DB connect → `serve(app)` · `src/app.ts` wires middleware and `/api/v1`.

---

## 2. Folder structure

Canonical tree: [`../BE_TREE_DETAILED.txt`](../BE_TREE_DETAILED.txt). Summary:

```
api-ts-prisma/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── src/
│   ├── server.ts
│   ├── app.ts
│   ├── config/
│   ├── routes/                # Mounted under /api/v1
│   ├── controllers/
│   ├── services/
│   ├── repositories/
│   ├── middleware/
│   ├── validations/
│   ├── redis/
│   ├── utils/
│   ├── docs/openapiSpec.ts
│   └── types/context.ts
└── package.json
```

**Typical request flow:** `Client → app.ts → /api/v1 → routes → middleware → controller → service → Prisma / Redis / Supabase storage → response()`.

---

## 3. Global middleware order

Order in `src/app.ts` matters (Hono):

1. `app.onError(errorHandler)`
2. `requestId` — `X-Request-Id`
3. `secureHeaders()`
4. `httpLogger`
5. `cors` — `FRONTEND_URL` may be comma-separated; `credentials: true`
6. `/api/v1/*` — rate limit then mounted `api` router
7. `GET /` — welcome JSON
8. `serveStatic` — `/public/*`
9. `notFound` — 404 JSON

---

## 4. API routes

All paths below are under **`/api/v1`** (prefix with `APP_URL`). Full tables also in [`../README.md`](../README.md).

### Meta / health / docs

| Method | Path | Notes |
|--------|------|--------|
| GET | `/` | Welcome JSON (`message`, `version`, `apiVersion`) |
| GET | `/health` | DB + Redis connectivity |
| GET | `/docs` | Swagger UI if `API_DOCS_ENABLED` |
| GET | `/enums` | `authenticate` |
| GET | `/stats` | `authenticate`, `requireVerifiedEmail`, roles **`ADMIN`** or **`SUPER_ADMIN`** |

### Admin — `/admin`

All routes: `authenticate`, `requireVerifiedEmail`, **`ADMIN`** or **`SUPER_ADMIN`**.

| Method | Path | Notes |
|--------|------|--------|
| GET | `/admin/dashboard` | Platform stats (same data as `/stats`) |
| GET | `/admin/users` | Paginated user list (`page`, `limit`, `search`, `type`, `status`) |
| PATCH | `/admin/users/:userId` | Update `status`; `type` requires **`SUPER_ADMIN`** |

### Auth — `/auth`

| Method | Path | Notes |
|--------|------|--------|
| POST | `/auth/register` | Rate limit + Zod |
| POST | `/auth/login` | Rate limit + Zod |
| POST | `/auth/refresh` | Cookie-based refresh |
| GET | `/auth/me` | `authenticate` — profile + optional `goals` |
| PATCH | `/auth/me/profile` | Profile + optional goal fields (`dailyWaterGlassesGoal` 1–24, null means 8). A saved `bodyWeightKg` is also written to today's row in `body_weight_logs` |

### Domain routes (summary)

| Prefix | Notes |
|--------|--------|
| `/me/documents` | Multipart uploads |
| `/me/nutrition-diary`, `/me/log-food-shell`, `/me/dashboard` | Carry the water goal too (`waterGlassesGoal`, 8 when unset; `goal.dailyWaterGlassesGoal`), because the user in `/auth/refresh` has no goals |
| `/me/body-weight` | `GET ?days=7–365` (default 90): weigh-ins oldest first plus `heightM` for BMI. One row per Malaysia-time day (`body-weight.service.ts`) |
| `/me/progress-shell`, `/follows/public/:username` | Both also return `achievements`: weekly streak (current and best), totals and eight badges, worked out from activities on each read (`achievements.service.ts`). A public profile counts public activities only |
| `/activities` | CRUD + GeoJSON route. `type` is one of `ACTIVITY_TYPES` (`constants/activity-types.ts`): `RUNNING`, `WALKING`, `CYCLING`, `WORKOUT`, `BADMINTON`, `FOOTBALL`, and `HIKING`, which the app no longer offers and shows as walking. A new public activity also tells up to three members it took this week's distance lead from (`leaderboard-overtake.service.ts`, notification type `LEADERBOARD`, once a week per pair). `mapVisibility` (`full`, `ends`, `hidden`; stored on the route, missing means `full`) sets how much of the route others see; the owner always sees all of it (`helpers/routePrivacy.ts`) |
| `/posts` | Feed, comments, likes |
| `/weekly-stats` | Aggregates + history |
| `/messages` | Chat |
| `/me/nutrition-diary/estimate` | `POST { name, servingLabel?, locale? }` answers `{ servingLabel, kcal, protein, carbs, fat }`, estimated by Gemini with the same key, relay and fallback as Torabot. Saves nothing: the app fills in its Add food form, which the person can change. Only the food and amount are sent. Estimates are kept in Redis for 30 days per food, amount and language, for everyone. `422 FOOD_NOT_RECOGNISED_422` when it is not a food; `502 FOOD_ESTIMATE_FAILED_502` or the `TORABOT_*` errors when Gemini fails. 20 an hour per user, counted apart from the chat (`food-estimate.service.ts`) |
| `/torabot` | AI coach (Gemini, `GEMINI_MODEL`). `POST /chat/stream` `{ message ≤ 2000, locale? }` answers with server-sent events: `delta` `{ text }` as the reply is written, then `done` `{ question, reply }` once both are stored, or `error` `{ statusCode, errorCode, message, data? }` if Gemini stops midway. A failure before the first words is a plain JSON error. `POST /chat` takes the same body and returns `{ question, reply }` whole. Either way the pair is stored only when the reply is complete, otherwise nothing is saved and the error is `503 TORABOT_BUSY_503`, `TORABOT_UNAVAILABLE_503`, `TORABOT_DAILY_LIMIT_503` (the free tier's daily quota is used up; `data.retryAt` is the next midnight Pacific, when Google resets it) or `502 TORABOT_FAILED_502`. Rate limited per user across both routes (`RATE_LIMIT_TORABOT_*`, 20 an hour). `GET /messages?before=&limit=` pages the history oldest first; `DELETE /messages` clears it. Each question carries the person's name (the name they gave, else their username) and a summary of their own data: this week, the four weeks before, the last five activities (calories burned), goals, weight, height and BMI (worked out as the app's Body stats card does; when one is missing it says where to add it), and today's food diary (calories and macros eaten against the eating goal, plus up to 12 food names). No places or routes — `torabot.service.ts` `describeUser`. `APP_GUIDE` there lists what the app can and cannot do, so Torabot does not make features up: change it whenever a screen it names changes |
| `/leaderboard` | Rankings |
| `/challenges` | Community challenges for members: `GET /`, `GET /:id`, `POST`/`DELETE /:id/join`. Each challenge sums its participants' **public** activities inside its window and sports (empty `activityTypes` means all; `WALKING` also counts `HIKING`) by `DISTANCE`, `ACTIVITIES` or `CALORIES`, the same rules as the leaderboard. Responses add `viewer { joined, value, rank }`. Joining an ended challenge is `409 CHALLENGE_ENDED_409`. Guests read the same lists at `/public/challenges` and `/public/challenges/:id`. Progress is cached per challenge (`CACHE_LEADERBOARD_TTL_SEC`) and dropped when activities, profile pictures or accounts change (`challenges.service.ts`) |
| `/meetups` | Group sessions ("Jom Bersukan"), verified members only because a session says where people will be. `GET /` soonest first (until two hours after the start; a cancelled one stays for those who had joined), `POST /` `{ title, sport, place, startsAt, capacity?, note? }` within 60 days and at most five upcoming per host (`409 MEETUP_LIMIT_409`), `GET /:id` with everyone going, `DELETE /:id` cancels (host only), `POST`/`DELETE /:id/join`. Joining locks the session row, so the last place goes to one person: `409 MEETUP_FULL_409`, or `MEETUP_CLOSED_409` once started or cancelled. The host is a member and cannot leave (`409 MEETUP_HOST_CANNOT_LEAVE_409`). Joining pushes to the host once a day per person, cancelling pushes to everyone else |
| `/admin/meetups` | `GET` the latest 100, `DELETE /:id` cancels. Audited as `MEETUP_CANCELLED` |
| `/jobs/reminders` | `POST` with the `x-job-secret` header, called daily by `.github/workflows/reminders.yml`. Pushes to members who turned reminders on and have logged nothing for exactly 3, 7 or 14 days. Runs once a day however often it is called. Without `JOBS_SECRET` every `/jobs/*` route is a 404, and `GET /notifications/preferences` answers `remindersAvailable: false`, which hides the switch in the app |
| `/admin/challenges` | `GET` all, `POST` create, `PATCH /:id` edit or close (`isActive: false`). Audited as `CHALLENGE_*` |
| `/admin/impact` | Twelve Malaysia-time weeks, oldest first: active members, km, activities, new members, posts; plus totals (members, activities, km, active in the last 28 days, challenge participants, Pro interest). Cached as `stats:impact` (`impact.service.ts`) |
| `/public/community-stats` | `{ members, activities, km }` for the whole community, sums only. Cached 10 minutes |
| `/me/pro-interest` | `GET` state, `POST { plan?: 'pro' }` register (keeps the first date), `DELETE` withdraw |

---

## 5. Authentication

1. Client sends `Authorization: Bearer <access_token>` (Supabase JWT).
2. `authenticate` middleware: blacklist check → `supabase.auth.getUser` → `ensureDbUser`.
3. Roles: **`ATHLETE`**, **`ADMIN`**, **`SUPER_ADMIN`**.
4. `requireVerifiedEmail` returns 403 if email not confirmed.
5. Refresh: `POST /api/v1/auth/refresh` with httpOnly cookies.

---

## 6. Prisma schema summary

File: `prisma/schema.prisma` (PostgreSQL).

**Models (excerpt):** User, Profile, UserGoal, Activity, Post, Comment, PostLike, Message, WeeklyStats, ChatbotMessage, Document.

DB columns: **snake_case** (`@map`); Prisma Client: **camelCase**.

---

## 7. Response envelope

`src/utils/response.ts`:

- **Success:** `statusCode`, `success`, `message`, optional `data`, `meta`, `links`
- **Failure:** `errorCode`, `timestamp`, `errors` (via `AppError`)

---

## 8. Environment variables

Validated in `src/config/env.ts` (Zod). See `.env.example` for: `PORT`, `APP_URL`, `FRONTEND_URL`, `DATABASE_URL`, `DIRECT_URL`, Supabase, Resend, Upstash, rate limits, Torabot/Gemini keys.

---

## 9. Related docs

- [`TESTING.md`](./TESTING.md) — manual API testing
- [`architecture-guardrails.md`](./architecture-guardrails.md) — mutation checklist
- [`OVERVIEW.md`](./OVERVIEW.md) — end-to-end system diagram
- [`../../frontend-fitora/docs/API_INTEGRATION.md`](../../frontend-fitora/docs/API_INTEGRATION.md) — how the web app calls this API

---

*Update this file when backend routes, middleware, or schema change.*
