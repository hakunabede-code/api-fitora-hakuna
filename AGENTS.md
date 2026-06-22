# FITORA — AI agent guide

This file is the **entry point for Cursor and other AI assistants** working in this monorepo. Read it before making changes.

## Monorepo layout

| Package | Path | Role |
|---------|------|------|
| **API** | `api-ts-prisma/` | Hono + Prisma 7 + PostgreSQL (Supabase) + Redis |
| **Web** | `frontend-fitora/` | Next.js 16 App Router + TanStack Query + next-intl |
| **Admin** | `admin-fitora/` | Backoffice (port 3000) — ADMIN / SUPER_ADMIN only |

> **Important:** The active frontend is **`frontend-fitora/`**, not `frontend/`. CI may still reference a legacy `frontend/` job — treat `frontend-fitora/` as canonical.

## Documentation hierarchy (read in this order)

1. **[`docs/AI_STANDARDS.md`](docs/AI_STANDARDS.md)** — coding standards (AI must follow)
2. **[`docs/OVERVIEW.md`](docs/OVERVIEW.md)** — monorepo layout + end-to-end diagram
3. **Backend** — [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/TESTING.md`](docs/TESTING.md), [`docs/architecture-guardrails.md`](docs/architecture-guardrails.md)
4. **Frontend** — [`../frontend-fitora/docs/ARCHITECTURE.md`](../frontend-fitora/docs/ARCHITECTURE.md), [`../frontend-fitora/docs/API_INTEGRATION.md`](../frontend-fitora/docs/API_INTEGRATION.md)
5. **[`docs/FITORA_ARCHITECTURE.md`](docs/FITORA_ARCHITECTURE.md)** — locked decisions (maps, Realtime, Torabot)
6. **Package READMEs** — [`README.md`](README.md), [`../frontend-fitora/README.md`](../frontend-fitora/README.md)

Canonical Cursor rules: **`.cursor/rules/`** (symlinked from `fullstack-fitora/.cursor/rules/` when workspace is the parent folder).

## Core conventions (summary)

### Backend (`api-ts-prisma/`)

```
Request → routes → middleware → controller → service → Prisma/Redis
```

- **Validation:** Zod schemas in `validations/` + `validateZod` middleware
- **Errors:** throw `AppError` in services; global `errorHandler` formats JSON
- **Responses:** use `response()` helper — never ad-hoc success shapes
- **Auth:** `authenticate` + `requireVerifiedEmail` on protected routes; authz in services
- **Mutations:** support `Idempotency-Key`; multi-step writes use `prisma.$transaction`
- **New endpoints:** update `docs/ARCHITECTURE.md` route tables and OpenAPI if applicable

### Frontend (`frontend-fitora/`)

- **Routes:** `app/[locale]/(app)/` for authenticated shell; `(fullscreen)/` for print views
- **HTTP:** all API calls through `lib/api/http-client.ts` (401 refresh is centralized)
- **API modules:** one file per domain in `lib/api/` (e.g. `feed-api.ts`)
- **Server state:** TanStack Query via `hooks/use-queries.ts` and shell hooks (`use-*-shell.ts`)
- **Client auth:** Zustand `lib/stores/auth-store.ts` only — no other global stores
- **UI:** product components in `components/fitora/`; primitives in `components/ui/`
- **i18n:** user-facing strings in `messages/` via next-intl — never hardcode copy in components
- **Files:** kebab-case; `"use client"` only where needed

### Database

- Prisma schema: `api-ts-prisma/prisma/schema.prisma`
- DB columns: **snake_case** (`@map`); TypeScript: **camelCase**
- Team/production: `pnpm run db:migrate` — not `db:push`
- Follow migration guardrails in `architecture-guardrails.md`

## API contract

- **Base path:** `{APP_URL}/api/v1`
- **Frontend env:** `NEXT_PUBLIC_API_URL` = API origin only (no trailing slash)
- **Credentials:** `withCredentials: true` / cookies for refresh token
- **Envelope:** `{ statusCode, success, message, data?, meta?, links? }`
- **Error codes:** `SCREAMING_SNAKE_STATUS` (e.g. `VALIDATION_ERROR_422`)

## Quality gates (run before finishing)

| Package | Commands |
|---------|----------|
| API | `pnpm lint`, `pnpm build` (from `api-ts-prisma/`) |
| Frontend | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` (from `frontend-fitora/`) |
| Admin | `pnpm lint`, `pnpm typecheck`, `pnpm build` (from `admin-fitora/`) |

## Change discipline

1. **Minimize scope** — only touch files required for the task
2. **Match existing patterns** — read neighboring files before adding code
3. **No secrets in git** — never commit `.env` files
4. **No drive-by refactors** — don't rename or reformat unrelated code
5. **Update docs** when adding routes, env vars, or architectural decisions
6. **Commits** — only when explicitly requested by the user

## When unsure

- Search for an existing pattern in the same layer (route, hook, component) and extend it
- Check `../frontend-fitora/docs/SOURCE_TREE.md` and `BE_TREE_DETAILED.txt` for where new files belong
- Prefer shell/BFF endpoints for page-level aggregates over many client round-trips
