# FITORA — Backend API

REST API for **FITORA**: fitness activities (six sports), social feed, chat, weekly stats, leaderboard, community challenges, group sessions, weight and water tracking, badges, Torabot (AI coach), and auth (email/password + OAuth via Supabase).

## Tech stack

- **Runtime:** Node.js, TypeScript, **Hono** (`hono` + `@hono/node-server`)
- **Database:** **PostgreSQL** on **Supabase**, **Prisma 7**
- **Auth:** Supabase Auth (JWT access tokens, httpOnly refresh cookies)
- **Cache / limits:** Upstash Redis (rate limiting, OTP, refresh rotation, signed URL cache)
- **Email:** Resend (optional)
- **Validation:** Zod
- **Uploads:** Multipart middleware + `file-type` → Supabase Storage
- **HTTP hardening:** `hono/secure-headers` in **`src/app.ts`**

## Getting started (local)

Boot the API **from this directory** (`api-ts-prisma`). The Next.js app lives at **`../frontend-fitora/`**.

### Prerequisites

| Requirement | Notes |
|-------------|--------|
| **Node.js** | 20.x or 22.x (LTS) |
| **pnpm** | See [`pnpm-lock.yaml`](./pnpm-lock.yaml) |
| **PostgreSQL** | Supabase (`DATABASE_URL`, `DIRECT_URL`) |
| **Upstash Redis** | REST URL + token |
| **Resend** (optional) | Transactional email |

### Install

```bash
cd api-ts-prisma
pnpm install
cp .env.example .env
# Edit .env — validated at startup (src/config/env.ts)
```

### Database

```bash
pnpm run db:generate
pnpm run db:migrate
```

Optional: **`pnpm run db:seed`** — see `prisma/seed.ts` and `.env.example` for seed users (e.g. admin) and requirements (`SUPABASE_SERVICE_KEY`, etc.).

### Run

```bash
pnpm run dev
```

- **`GET /api/v1/`** — welcome / version
- **`GET /api/v1/health`** — DB + Redis
- **`GET /api/v1/docs`** — Swagger when `API_DOCS_ENABLED`

Production: `pnpm run build && pnpm start`.

**Swagger:** With `NODE_ENV=development`, **`API_DOCS_ENABLED`** defaults **on** — open **`http://localhost:4000/api/v1/docs`**.

### Full stack

After the API is healthy, configure **`../frontend-fitora/`** with **`NEXT_PUBLIC_API_URL`** pointing at this API origin and the **same** Supabase project.

**Docs:** [`docs/README.md`](docs/README.md) (hub) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (BE) · [`../frontend-fitora/docs/README.md`](../frontend-fitora/docs/README.md) (FE) · [`AGENTS.md`](AGENTS.md) (AI)

### Common issues

| Symptom | What to check |
|---------|----------------|
| `Invalid environment configuration` | Required `.env` keys; stray quotes |
| Migrations fail | **`DIRECT_URL`** direct Postgres (e.g. port **5432**) for Prisma migrate |
| CORS | **`FRONTEND_URL`** matches browser origin exactly |
| Redis / rate limits | **`UPSTASH_*`** project |

---

## Version

- **npm package:** SemVer in [`package.json`](./package.json).
- **`GET /api/v1/`** returns `{ message, version, apiVersion, timestamp }` (not the standard `response()` envelope).

---

## Prisma commands

| Command | Purpose |
|---------|---------|
| `pnpm run db:generate` | Generate Prisma Client |
| `pnpm run db:push` | Schema sync (prototyping only) |
| `pnpm run db:migrate` | Migrations (team/production) |
| `pnpm run db:studio` | Prisma Studio |
| `pnpm run db:seed` | Seed script |
| `pnpm run db:clear` | Truncate app tables (`clear-data.sql`) |
| `pnpm run db:nuke` | Drop `public` schema — then **`migrate deploy`** to rebuild |

---

## Row Level Security (Supabase)

Migrations enable **RLS** on application tables with **no permissive policies** for anon/PostgREST where applicable — the **API uses Prisma** with the database owner connection. Re-run **`pnpm run db:migrate`** if Security Advisor flags drift.

---

## Authentication

- **Access:** `Authorization: Bearer <access_token>` on protected routes.
- **Refresh:** `POST /api/v1/auth/refresh` with **httpOnly** cookie; clients should use **`credentials: 'include'`** / Axios **`withCredentials: true`**.
- **OAuth (Google):** Browser completes PKCE with Supabase, then **`POST /api/v1/auth/oauth-session`** with the Supabase refresh token so the API can set the same refresh cookie as email login.

### Roles

Prisma **`UserType`**: **`ATHLETE`**, **`ADMIN`**, **`SUPER_ADMIN`**. Route guards use **`authorize(...)`** in middleware.

### Bootstrap admin (outline)

Use Supabase Dashboard to create a user, then ensure **`users`** row has `type` **`ADMIN`** or **`SUPER_ADMIN`** matching that auth UUID — or run **`pnpm run db:seed`** if your seed defines admin credentials (see `prisma/seed.ts`).

---

## Response format

Most handlers use **`response()`** from `src/utils/response.ts`. **Exceptions:** `GET /api/v1/` and `GET /api/v1/health` use minimal JSON.

### Success (typical)

```json
{
  "statusCode": 200,
  "success": true,
  "message": "…",
  "data": {}
}
```

### Error

```json
{
  "statusCode": 400,
  "success": false,
  "message": "…",
  "errorCode": "…",
  "timestamp": "…",
  "errors": []
}
```

---

## API reference (`/api/v1`)

### Root & utilities

| Method | Path | Auth | Notes |
|--------|------|------|--------|
| GET | `/` | — | Welcome |
| GET | `/health` | — | DB + Redis |
| GET | `/enums` | Bearer | |
| GET | `/stats` | Bearer + verified | **`ADMIN`** or **`SUPER_ADMIN`** only |

### Auth — `/auth`

| Method | Path | Notes |
|--------|------|--------|
| POST | `/auth/register` | Rate limited |
| POST | `/auth/login` | Rate limited |
| POST | `/auth/oauth-session` | OAuth handoff |
| POST | `/auth/refresh` | Cookies |
| POST | `/auth/logout` | Bearer |
| GET | `/auth/me` | Includes **`goals`** when `UserGoal` exists |
| PATCH | `/auth/me` | |
| PATCH | `/auth/me/profile` | Profile + optional **`weeklyDistanceKmGoal`**, **`dailyCalorieGoal`** |
| PATCH | `/auth/me/password` | |
| … | (forgot / verify / reset) | See `auth.routes.ts` |

### Me — `/me`

Bearer + verified email.

| Method | Path | Notes |
|--------|------|--------|
| GET, POST, PATCH, DELETE | `/me/documents`… | User documents (multipart on POST) |

### Activities — `/activities`

| Method | Path | Notes |
|--------|------|--------|
| GET | `/activities` | Query: page, limit, userId, publicOnly |
| POST | `/activities` | Create workout + JSON route |
| GET/PATCH/DELETE | `/activities/:id` | |

### Posts — `/posts`

| Method | Path | Notes |
|--------|------|--------|
| GET | `/posts` | Feed |
| POST | `/posts` | |
| GET | `/posts/:id` | |
| DELETE | `/posts/:id` | |
| POST | `/posts/:id/comments` | |
| POST | `/posts/:id/like` | |

### Weekly stats — `/weekly-stats`

| Method | Path | Notes |
|--------|------|--------|
| GET | `/weekly-stats/history` | **`weeks`** query — registered **before** `GET /` in router |
| GET | `/weekly-stats` | Optional **`weekStart`** |

### Messages — `/messages`

| Method | Path | Notes |
|--------|------|--------|
| GET | `/messages` | List |
| POST | `/messages` | Create |

### Torabot (AI) — `/torabot`

| Method | Path | Notes |
|--------|------|--------|
| POST | `/torabot/chat/stream` | Body per `torabot.validation.ts`; the reply as server-sent events (`delta`, `done`, `error`) |
| POST | `/torabot/chat` | Same body; the whole reply as JSON |
| GET | `/torabot/messages` | History, oldest first: `before`, `limit` |
| DELETE | `/torabot/messages` | Clear the history |

### Leaderboard — `/leaderboard`

| Method | Path | Notes |
|--------|------|--------|
| GET | `/leaderboard` | Query: **`period`** (week \| month \| all), **`metric`** (distance \| calories), **`limit`** |

---

## Environment variables

Copy **[`.env.example`](./.env.example)**. Server validates via **`src/config/env.ts`**: `PORT`, `APP_URL`, `FRONTEND_URL`, `DATABASE_URL`, `DIRECT_URL`, Supabase keys, Upstash, Resend, rate limits, optional **Gemini / Torabot** keys as listed in the example file.

---

## CORS, cookies, production

- **`FRONTEND_URL`** — comma-separated origins; **`credentials: true`**.
- Refresh cookies: production uses **`SameSite=None`** + **`Secure`** for cross-origin API calls.
- **`GET /health`** returns **503** if DB or Redis check fails.

---

## File uploads

Multipart **`multipart/form-data`**. Limits and MIME types match API config and `documentValidation` / upload middleware. Files go to **Supabase Storage**, not local disk.

---

## Repository layout (summary)

```
api-ts-prisma/
├── prisma/
├── src/
│   ├── app.ts, server.ts
│   ├── routes/          # auth, me, activities, posts, weeklyStats, messages, torabot, leaderboard
│   ├── controllers/
│   ├── services/
│   ├── repositories/
│   ├── middleware/
│   ├── validations/
│   ├── redis/
│   ├── helpers/
│   └── types/
└── package.json
```

**Frontend:** **[`../frontend/README.md`](../frontend/README.md)**.

---

## License

Add a `LICENSE` at the repo root if you open-source the project.
