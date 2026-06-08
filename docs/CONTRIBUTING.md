# Contributing to FITORA

Workflow for human contributors and AI-assisted development. **Standards:** [`AI_STANDARDS.md`](./AI_STANDARDS.md). **AI entry point:** [`AGENTS.md`](../AGENTS.md).

---

## Prerequisites

| Tool | Version |
|------|---------|
| Node.js | 20.x or 22.x LTS |
| pnpm | 9.x (see each package `packageManager` field) |
| PostgreSQL | Supabase project |
| Redis | Upstash (API rate limits, sessions) |

---

## Local setup

### 1. API

```bash
cd api-ts-prisma
cp .env.example .env   # fill Supabase, DB, Redis, etc.
pnpm install
pnpm run db:migrate
pnpm dev               # default http://localhost:4000
```

### 2. Frontend

```bash
cd frontend-fitora
cp .env.example .env   # NEXT_PUBLIC_API_URL, Supabase keys (same project as API)
pnpm install
pnpm dev               # http://localhost:3000
```

Ensure API `FRONTEND_URL` includes `http://localhost:3000` for CORS and cookies.

---

## Development workflow

### Branching

- Feature branches from `main` / `master`
- One logical change per PR when possible (API contract + frontend client + hook together is fine)

### Before opening a PR

**API** (`api-ts-prisma/`):

```bash
pnpm lint
pnpm build    # includes prisma generate + tsc
pnpm test     # when tests exist for your change
```

**Frontend** (`frontend-fitora/`):

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

CI runs these on push/PR (see `.github/workflows/ci.yml`).

### Adding a new API endpoint

1. Zod schema in `validations/`
2. Service method with authz + `AppError`
3. Controller handler returning `response()`
4. Route with middleware (`authenticate`, `validateZod`, rate limit as needed)
5. Frontend: `lib/api/{domain}-api.ts` + hook
6. Update `docs/ARCHITECTURE.md` + `README.md` route tables; frontend: `frontend-fitora/docs/API_INTEGRATION.md` if client contract changes
7. Check `architecture-guardrails.md` mutation checklist

### Adding a new page (frontend)

1. Route under `app/[locale]/(app)/` (or appropriate group)
2. Shell hook if page needs aggregated data
3. Components in `components/fitora/`
4. Strings in `messages/en.json` and `messages/ms.json`
5. Update `frontend-fitora/docs/SOURCE_TREE.md` if adding new frontend folders

### Database changes

1. Edit `prisma/schema.prisma`
2. `pnpm run db:migrate` locally (name migration descriptively)
3. Run guardrail preflight from `architecture-guardrails.md`
4. Never commit connection strings

---

## Code review checklist

- [ ] Follows layered architecture (no Prisma in controllers)
- [ ] Zod validation on all inputs
- [ ] Standard response/error envelope
- [ ] Auth middleware on protected routes; authz in services
- [ ] Frontend uses `http-client.ts` only
- [ ] i18n strings externalized (en + ms)
- [ ] No secrets or `.env` in diff
- [ ] Docs updated if routes/env/architecture changed
- [ ] Lint + build pass locally

---

## Documentation

| Doc | When to update |
|-----|----------------|
| `api-ts-prisma/docs/ARCHITECTURE.md` | Backend routes, middleware, schema |
| `frontend-fitora/docs/ARCHITECTURE.md` | Frontend routing, client patterns |
| `FITORA_ARCHITECTURE.md` | Locked product/tech decisions |
| `AI_STANDARDS.md` | New conventions for AI/contributors |
| `SOURCE_TREE.md` / `frontend-fitora/docs/SOURCE_TREE.md` | New folders or features |
| `AGENTS.md` | High-level AI behavior changes |
| `.cursor/rules/*.mdc` | Enforceable rules derived from standards |

---

## Getting help

- Architecture overview: [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- API reference tables: [`../README.md`](../README.md)
- Frontend tree: [`../../frontend-fitora/docs/SOURCE_TREE.md`](../../frontend-fitora/docs/SOURCE_TREE.md)
- Manual API testing: [`TESTING.md`](./TESTING.md)
- Frontend docs: [`../../frontend-fitora/docs/README.md`](../../frontend-fitora/docs/README.md)
