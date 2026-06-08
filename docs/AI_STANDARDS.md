# FITORA — AI & contributor standards

Standards for **long-term maintainability and scalability**. AI assistants and human contributors should follow this document. Cursor rules in `.cursor/rules/` enforce the most critical items automatically.

**Related:** [`AGENTS.md`](../AGENTS.md) (quick reference), [`CONTRIBUTING.md`](./CONTRIBUTING.md) (workflow), [`ARCHITECTURE.md`](./ARCHITECTURE.md) (system design).

---

## 1. Monorepo boundaries

| Concern | Location | Do not |
|---------|----------|--------|
| REST API, Prisma, Redis, uploads | `api-ts-prisma/` | Put business logic in Next.js route handlers (except BFF/share-image) |
| UI, client state, i18n, PWA | `frontend-fitora/` | Call Prisma or hold DB credentials |
| Cross-cutting docs | `api-ts-prisma/docs/` (hub) | Duplicate architecture in package READMEs |
| Backend docs | `api-ts-prisma/docs/` | Put FE-only docs in `frontend-fitora/docs/` |
| Frontend docs | `frontend-fitora/docs/` | Put BE-only docs in `api-ts-prisma/docs/` |
| AI/Cursor config | `api-ts-prisma/.cursor/rules/`, `api-ts-prisma/AGENTS.md` | Scatter one-off instructions in random markdown |

**Package manager:** `pnpm` only. Node **20.x or 22.x** (LTS).

---

## 2. Backend standards (`api-ts-prisma/`)

### 2.1 Layered request flow

Every HTTP feature follows this chain:

```
routes/*.routes.ts → middleware → controllers/*.controller.ts → services/*.service.ts → db (Prisma)
```

| Layer | Responsibility | Must not |
|-------|----------------|----------|
| **Routes** | Mount paths, apply middleware, bind handlers | Contain business logic |
| **Controllers** | Read `validatedBody`/`validatedParams`/`validatedQuery`, call service, return `response()` | Query Prisma directly |
| **Services** | Business rules, transactions, throw `AppError` | Parse raw request bodies |
| **Repositories** | Thin DB access (`base.repository.ts`, named repos) | Replace service-layer authz |

**Shell services** (`*-shell.service.ts`): BFF-style aggregates for frontend first paint. Keep them read-only aggregations; mutations stay on domain routes.

### 2.2 Naming

| Artifact | Pattern | Example |
|----------|---------|---------|
| Routes | `{resource}.routes.ts` | `posts.routes.ts` |
| Controllers | `{resource}.controller.ts`, verb handlers | `listPosts`, `createPost` |
| Services | `{domain}.service.ts` | `messages.service.ts` |
| Validations | `{domain}.validation.ts` | `posts.validation.ts` |
| Schemas | `{action}{Source}Schema` | `createPostBodySchema` |
| Error codes | `DOMAIN_REASON_STATUS` | `CHAT_ROOM_NOT_FOUND_404` |

Use `.js` extensions in TypeScript imports (ESM project).

### 2.3 Validation

```typescript
// routes — always validate before controller
posts.post('/', validateZod(createPostBodySchema, 'body'), ctrl.createPost)

// controller — read typed validated data
const body = c.get('validatedBody') as CreatePostBody
```

- Coerce query numbers with `z.coerce.number()`
- Cross-field rules: `superRefine`
- Validation failures return **422** with standard error envelope

### 2.4 Errors and responses

**Success** — always via `helpers/response.ts`:

```json
{ "statusCode": 200, "success": true, "message": "...", "data": { } }
```

**Failure** — `AppError` or inline middleware JSON:

```json
{ "statusCode": 422, "success": false, "message": "...", "errorCode": "VALIDATION_ERROR_422", "timestamp": "...", "errors": [] }
```

- Services throw `AppError` for domain failures
- Never swallow errors in empty `catch` blocks
- Log 5xx at `error` level; 4xx at `warn`

### 2.5 Auth and authorization

```typescript
// Protected resource routes
resource.use('*', authenticate, requireVerifiedEmail)

// Role-restricted
stats.get('/', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), ctrl.getStats)
```

- **Authentication** in middleware
- **Authorization** (ownership, visibility) in **service layer**
- Roles: `ATHLETE`, `ADMIN`, `SUPER_ADMIN`

### 2.6 Mutations checklist

Before merging new/changed write endpoints (see `architecture-guardrails.md`):

1. Zod schema for body/params/query
2. `authenticate` (+ `requireVerifiedEmail` if needed)
3. Service-level authz
4. `Idempotency-Key` support on mutations
5. `prisma.$transaction` for multi-step writes
6. Stable ordering on list endpoints
7. Structured logging with `requestId`

### 2.7 Tests

- Framework: **Vitest** (`src/**/*.test.ts`)
- Prioritize: validations, auth services, helpers, pagination
- Co-locate tests next to source files
- Run: `pnpm test` from `api-ts-prisma/`

---

## 3. Frontend standards (`frontend-fitora/`)

### 3.1 Folder placement

| Adding… | Put it in… |
|---------|------------|
| New authenticated page | `app/[locale]/(app)/{route}/page.tsx` |
| Reusable product UI | `components/fitora/` |
| shadcn primitive | `components/ui/` |
| Domain API calls | `lib/api/{domain}-api.ts` |
| React Query hook | `hooks/use-{feature}.ts` or extend `hooks/use-queries.ts` |
| Pure domain logic | `lib/fitora/` |
| User-visible strings | `messages/en.json`, `messages/ms.json` |
| Server-only code | `lib/server/` |

There is **no** `features/` or `shared/` directory — follow the table above.

### 3.2 API client rules

- **Single HTTP entry:** `lib/api/http-client.ts` — all modules import `http` from here
- **Domain modules** return `ApiResponse<T>`; check `success` before using `data`
- **Paths:** use `/api/...`; client rewrites to `/api/v1/...`
- **Never** create a second Axios instance
- **Public routes:** use `publicGet` / `publicPost` (`skipAuth`)

### 3.3 State management

| State type | Tool | Location |
|------------|------|----------|
| Server/async data | TanStack Query | `hooks/use-queries.ts`, `hooks/use-*-shell.ts` |
| Auth session | Zustand | `lib/stores/auth-store.ts` |
| URL state | `nuqs` or search params | page-level |
| Form state | react-hook-form + zod | component-level |

**Shell pattern** (preferred for page loads):

1. `use-*-shell.ts` fetches `app-shells-api.ts` aggregate
2. Seeds child query caches via `use-shell-backed-query.ts`
3. Child hooks read from cache — no waterfall

Query keys: tuple arrays, e.g. `["feedPosts", tab, userId, cursor]`.

### 3.4 Component patterns

```tsx
// Page = orchestration only
export default function FeedPage() {
  const { data, isLoading } = useFeedShell()
  // compose fitora components
}

// Heavy client components — lazy load
// post-card-dynamic.tsx wraps post-card.tsx with next/dynamic
```

- `"use client"` only when using hooks, events, or browser APIs
- Use `cn()` + CVA for variants (shadcn style)
- Skeleton components for loading states (`*-skeleton.tsx`)
- Maps: Leaflet in-app; share PNG via `/api/share-image/[activityId]`

### 3.5 i18n

- Locales: `en`, `ms` — configured in `i18n/routing.ts`
- All user-facing copy via `useTranslations()` / server `getTranslations()`
- API error messages: `lib/i18n/translate-api-error.ts`
- Adding a string → update **both** `en` and `ms` JSON files

### 3.6 Tests

- Framework: **Vitest** + Testing Library
- Domain logic in `lib/fitora/*.test.ts`
- Run: `pnpm test` from `frontend-fitora/`

---

## 4. Database & Prisma

- Schema: `api-ts-prisma/prisma/schema.prisma`
- Column naming: `snake_case` in DB, `camelCase` in TS (`@map`)
- Migrations: `pnpm run db:migrate` (team/production)
- `db:push` only for local prototyping
- RLS enabled; API uses Prisma with owner connection (not PostgREST)
- Before unique/not-null migrations: run duplicate checks (see guardrails)

---

## 5. API ↔ frontend contract

When changing an API endpoint, update **all** of:

1. `api-ts-prisma/src/routes/` + validation + service
2. `frontend-fitora/lib/api/{domain}-api.ts`
3. Related hook in `hooks/`
4. `docs/ARCHITECTURE.md` route table
5. `api-ts-prisma/README.md` if behavior is user-facing

| Topic | Rule |
|-------|------|
| Base URL | `NEXT_PUBLIC_API_URL` + `/api/v1` prefix |
| Auth header | `Authorization: Bearer <supabase_jwt>` |
| Refresh | httpOnly cookies; `withCredentials: true` |
| Pagination | Return `meta` + `links` from API; consume in infinite queries |
| File upload | `multipart/form-data` to API; never direct DB |

---

## 6. Scalability principles

1. **Shell/BFF endpoints** for page-level data — avoid N+1 client fetches
2. **Keyset/cursor pagination** for high-volume lists (feed, messages)
3. **Cache-friendly queries** — stable sort keys, indexed filters
4. **Realtime** (Supabase): Postgres Changes for likes/comments; Broadcast for chat
5. **Idempotency** on all mutations — safe retries from mobile/PWA
6. **No fat controllers** — services stay testable as domain grows
7. **Feature flags / env** — new integrations behind validated env vars in `config/env.ts`

---

## 7. Documentation maintenance

Update docs when you change:

| Change | Update |
|--------|--------|
| New API route | `api-ts-prisma/docs/ARCHITECTURE.md`, `api-ts-prisma/README.md` |
| New env var (API) | `api-ts-prisma/.env.example` + `docs/ARCHITECTURE.md` |
| New env var (FE) | `frontend-fitora/.env.example` + `frontend-fitora/docs/ARCHITECTURE.md` |
| New frontend route | `frontend-fitora/docs/SOURCE_TREE.md` |
| New top-level folder | `api-ts-prisma/docs/SOURCE_TREE.md` |
| Architecture decision | `FITORA_ARCHITECTURE.md` |
| AI convention | `docs/AI_STANDARDS.md` + `.cursor/rules/` (in `api-ts-prisma/`) |

Keep package `docs/` folders as single source of truth — no duplicate analyse stubs.

---

## 8. Anti-patterns (never do)

| Anti-pattern | Why |
|--------------|-----|
| New Axios instance in a component | Breaks 401 refresh and auth |
| Prisma calls from Next.js pages | Bypasses authz and RLS strategy |
| Hardcoded UI strings | Breaks i18n |
| `db:push` in shared/production env | Non-reproducible schema |
| Empty `catch {}` blocks | Hides failures |
| Business logic in route files | Untestable, duplicates across endpoints |
| Committing `.env` | Security risk |
| Giant PRs mixing API + unrelated UI | Hard to review and revert |

---

*Last updated: 2026-06-08. Keep this file in sync with `.cursor/rules/` and `AGENTS.md`.*
