# FITORA API — manual testing notes

**Base URL:** `http://localhost:4000/api/v1` (or your `APP_URL` + `/api/v1`)

Use real accounts from your environment: **`pnpm run db:seed`** in **`api-ts-prisma/`** (see `prisma/seed.ts` and `.env.example` for required variables), or create users in **Supabase Auth** and align **`users.type`** in Postgres (`ATHLETE`, `ADMIN`, `SUPER_ADMIN`).

---

## 1. Prerequisites

1. API `.env` filled and valid (`src/config/env.ts`).
2. Migrations applied: `pnpm run db:migrate` from `api-ts-prisma/`.
3. Optional seed: `pnpm run db:seed`.
4. Start API: `pnpm dev` from `api-ts-prisma/`.

---

## 2. Health

```bash
curl -s http://localhost:4000/api/v1/health
```

---

## 3. Auth — login (access token)

```bash
curl -X POST http://localhost:4000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"YOUR_EMAIL","password":"YOUR_PASSWORD"}' \
  -c cookies.txt
```

Use the returned **`accessToken`** (or data field per your response envelope) as:

```bash
Authorization: Bearer <access_token>
```

---

## 4. FITORA routes (examples)

Replace **`TOKEN`** and IDs with real values.

**Me:**

```bash
curl -s http://localhost:4000/api/v1/auth/me \
  -H "Authorization: Bearer TOKEN"
```

**Activities list:**

```bash
curl -s "http://localhost:4000/api/v1/activities?page=1&limit=10" \
  -H "Authorization: Bearer TOKEN"
```

**Weekly stats history:**

```bash
curl -s "http://localhost:4000/api/v1/weekly-stats/history?weeks=7" \
  -H "Authorization: Bearer TOKEN"
```

**Leaderboard:**

```bash
curl -s "http://localhost:4000/api/v1/leaderboard?period=week&metric=distance&limit=10" \
  -H "Authorization: Bearer TOKEN"
```

**Posts (feed):**

```bash
curl -s "http://localhost:4000/api/v1/posts?page=1&limit=10" \
  -H "Authorization: Bearer TOKEN"
```

---

## 5. Admin stats

Requires **`ADMIN`** or **`SUPER_ADMIN`** + verified email:

```bash
curl -s http://localhost:4000/api/v1/stats \
  -H "Authorization: Bearer TOKEN"
```

---

## Legacy

Older versions of this guide listed Monash seed emails (head lecturer, lecturer, student). Those roles **do not exist** in the FITORA schema — use **`ATHLETE` / `ADMIN` / `SUPER_ADMIN`** only.
