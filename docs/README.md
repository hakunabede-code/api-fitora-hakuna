# FITORA — documentation hub

| Package | Path | Doc index |
|---------|------|-----------|
| **API (backend)** | `api-ts-prisma/` | This folder |
| **Web (frontend)** | `frontend-fitora/` | [`../../frontend-fitora/docs/README.md`](../../frontend-fitora/docs/README.md) |

## Audits and migration runbooks

These four lived in the parent `fullstack-fitora/` working folder, which is not
a git repository — so the production migration runbook, the same-site plan and
the whole audit trail had no version control and no backup anywhere. They now
live here, in the package the doc hub already designates as the monorepo hub.

Cross-repo references inside them use absolute GitHub URLs rather than relative
paths, because a relative path cannot leave the repository it sits in.

| Doc | Purpose |
|-----|---------|
| [`FITORA_AUDIT_AND_PLAN.md`](./FITORA_AUDIT_AND_PLAN.md) | Audit findings across all three packages + execution roadmap |
| [`SUPABASE_MIGRATION.md`](./SUPABASE_MIGRATION.md) | Prod cutover runbook for moving to a new Supabase project |
| [`SAME_SITE_API.md`](./SAME_SITE_API.md) | Staged plan to route the API same-site and drop the localStorage refresh token |
| [`MONOREPO_MIGRATION.md`](./MONOREPO_MIGRATION.md) | Planned pnpm workspace + shared `packages/*` extraction |

## Monorepo (shared)

| Doc | Purpose |
|-----|---------|
| [`OVERVIEW.md`](./OVERVIEW.md) | End-to-end diagram + monorepo layout |
| [`AI_STANDARDS.md`](./AI_STANDARDS.md) | Coding standards (AI + contributors) |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Local setup, PR workflow |
| [`FITORA_ARCHITECTURE.md`](./FITORA_ARCHITECTURE.md) | Locked product decisions (maps, Realtime, Torabot) |
| [`SOURCE_TREE.md`](./SOURCE_TREE.md) | Cross-package folder trees |
| [`../AGENTS.md`](../AGENTS.md) | AI agent entry point |

## Backend docs (`api-ts-prisma/docs/`)

| Doc | Purpose |
|-----|---------|
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Hono stack, middleware, routes, Prisma, auth |
| [`TESTING.md`](./TESTING.md) | Manual API testing (curl examples) |
| [`architecture-guardrails.md`](./architecture-guardrails.md) | Mutation + migration checklist |
| [`PRODUCTION_READINESS_AUDIT.md`](./PRODUCTION_READINESS_AUDIT.md) | Backend production audit |
| [`../README.md`](../README.md) | Setup, env, API reference tables |

## Frontend docs (`frontend-fitora/docs/`)

| Doc | Purpose |
|-----|---------|
| [`../../frontend-fitora/docs/ARCHITECTURE.md`](../../frontend-fitora/docs/ARCHITECTURE.md) | Next.js App Router, state, API client |
| [`../../frontend-fitora/docs/SOURCE_TREE.md`](../../frontend-fitora/docs/SOURCE_TREE.md) | Frontend folder tree |
| [`../../frontend-fitora/docs/API_INTEGRATION.md`](../../frontend-fitora/docs/API_INTEGRATION.md) | How the web app calls the API |
| [`../../frontend-fitora/docs/I18N_TRANSLATION_PLAN.md`](../../frontend-fitora/docs/I18N_TRANSLATION_PLAN.md) | i18n rollout plan |

## Quick start

1. **API:** `cd api-ts-prisma && pnpm install && pnpm run db:migrate && pnpm dev`
2. **Frontend:** `cd frontend-fitora && pnpm install && pnpm dev`

Ensure API `FRONTEND_URL` includes `http://localhost:3000` for CORS and cookies.

## AI-assisted development

Canonical Cursor rules: [`../.cursor/rules/`](../.cursor/rules/) (symlinked from `fullstack-fitora/.cursor/rules/`).
