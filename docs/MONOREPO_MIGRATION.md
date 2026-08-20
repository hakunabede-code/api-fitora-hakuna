# Monorepo migration plan

Status: **planned, not applied.** Blocked on coordinated deploy config changes across Railway (API) and Vercel (frontend + admin).

Related audit finding: `FITORA_AUDIT_AND_PLAN.md` → D2, C4.

## Why

Today `api-ts-prisma/`, `frontend-fitora/`, `admin-fitora/` each own an independent `pnpm-lock.yaml`, ESLint config, and `tsconfig.json`. Two direct consequences:

- **Duplication.** `admin-fitora/src/services/http-client.ts` and `admin-fitora/src/context/auth-store.ts` are simplified rewrites of `frontend-fitora/lib/api/http-client.ts` and `frontend-fitora/lib/stores/auth-store.ts`. Bug fixes on one side (see the 401 refresh dedup, hard-reset debounce, `FormData` Content-Type strip) don't propagate.
- **Contract drift.** `ApiResponse<T>` and error codes live in both `frontend-fitora/lib/types/api.ts` and `admin-fitora/src/types/api.ts`. Backend can add `links` / `timestamp` fields (already does — see `src/helpers/response.ts`) with no compile-time signal to the clients.

## Target shape

```
fullstack-fitora/
├── package.json                     ← root, dev-only scripts + shared devDeps
├── pnpm-workspace.yaml              ← lists all apps + packages/*
├── pnpm-lock.yaml                   ← single lockfile
├── packages/
│   ├── api-types/                   ← ApiResponse<T>, error codes, shared DTOs
│   ├── http-client/                 ← Axios core + 401 refresh + envelope helpers
│   ├── eslint-config/               ← flat config shared by all TS apps
│   └── tsconfig/                    ← base tsconfig.json extended by each app
├── api-ts-prisma/                   ← consumes @fitora/api-types
├── frontend-fitora/                 ← consumes @fitora/http-client, @fitora/api-types
└── admin-fitora/                    ← consumes @fitora/http-client, @fitora/api-types
```

## Why we did NOT flip the switch in one PR

The change surface is small in code terms but every deploy target must be updated in the same commit or the deploys break:

- **Railway (API).** Service root is set to `api-ts-prisma`. `pnpm install --frozen-lockfile` there today reads `api-ts-prisma/pnpm-lock.yaml`. After migration the lockfile only exists at the repo root — Railway must be reconfigured to run `pnpm install -F api-fitora` from the repo root, or the service root moved to `/`. See [`railway.toml`](../railway.toml).
- **Vercel (frontend, admin).** Each project's Root Directory is currently `frontend-fitora` / `admin-fitora`. After migration, either update Root Directory to `/` and set the Build/Install command to a `-F` filtered form, or leave Root Directory alone and configure Vercel's monorepo support explicitly (recommended: [ignored-build-step + turbo](https://vercel.com/docs/monorepos/turborepo)).
- **CI.** `.github/workflows/ci.yml` has three sibling jobs each `cd`-ing into a subdir. Root-workspace mode means one `pnpm install` at the top, then `pnpm -F <app>` for each command.

Failing to coordinate any one of these leaves the affected app unable to deploy until a follow-up commit lands.

## Migration steps (one PR per numbered step, in order)

### 1. Repo scaffolding (no code moves)

- Add root `package.json` (private, scripts only, no dependencies):
  ```json
  {
    "name": "fitora",
    "private": true,
    "packageManager": "pnpm@9.15.5",
    "scripts": {
      "lint": "pnpm -r lint",
      "typecheck": "pnpm -r typecheck",
      "test": "pnpm -r test",
      "build": "pnpm -r build"
    }
  }
  ```
- Add root `pnpm-workspace.yaml`:
  ```yaml
  packages:
    - "api-ts-prisma"
    - "frontend-fitora"
    - "admin-fitora"
    - "packages/*"
  ```
- **Do not delete child lockfiles yet.** They stay valid until step 3.

### 2. Update deploy platforms (Railway + Vercel)

- **Railway.** Change service Root Directory from `api-ts-prisma` to `/`. Update `railway.toml` `buildCommand` to `pnpm install --frozen-lockfile && pnpm -F api-fitora run build`; `startCommand` to `pnpm -F api-fitora run start`; `preDeployCommand` to `pnpm -F api-fitora run db:migrate:deploy`.
- **Vercel (frontend-fitora).** Change Root Directory to `/`; set Install Command to `pnpm install --frozen-lockfile`; Build Command to `pnpm -F frontend-fitora run build`; Output Directory to `frontend-fitora/.next`.
- **Vercel (admin-fitora).** Mirror the above with `admin-fitora`.

Ship these config changes ahead of step 3 — they must be live before the child lockfiles disappear.

### 3. Consolidate lockfiles

- `pnpm install` at repo root — this generates the single root `pnpm-lock.yaml`.
- Delete `api-ts-prisma/pnpm-lock.yaml`, `frontend-fitora/pnpm-lock.yaml`, `admin-fitora/pnpm-lock.yaml`.
- Update `.github/workflows/ci.yml`:
  ```yaml
  - uses: pnpm/action-setup@v4
    with: { version: 9 }
  - uses: actions/setup-node@v4
    with: { node-version: 22, cache: pnpm }
  - run: pnpm install --frozen-lockfile
  - run: pnpm -F api-fitora lint
  - run: pnpm -F api-fitora test
  - run: pnpm -F api-fitora build
  # repeat for frontend-fitora, admin-fitora
  ```

### 4. Extract `packages/api-types`

- Create `packages/api-types/package.json` with `"name": "@fitora/api-types"`, exports `ApiResponse<T>`, `ErrorCode`, DTOs (`User`, `Post`, `Activity`, etc.).
- Source truth: copy from `api-ts-prisma/src/types/*` (single-writer). Neither frontend nor admin edits it.
- Replace `frontend-fitora/lib/types/api.ts` and `admin-fitora/src/types/api.ts` imports with `import { ApiResponse } from '@fitora/api-types'`. Delete the duplicate files.
- Backend imports from the package too, so any envelope change propagates.

### 5. Extract `packages/http-client`

- Create `packages/http-client/` with the hardened frontend implementation as the base:
  - 401 refresh dedup (`refreshPromise` guard)
  - Hard-session-reset debounce with `sessionStorage` key
  - `FormData` Content-Type strip
  - `skipAuth` route list + `NO_REFRESH_ON_401` codes
- Accept configuration via a factory:
  ```typescript
  createHttpClient({
    baseURL,
    apiPrefix,
    getToken,
    onSessionExpired,
    translate,     // (key) => string  — decouples i18n
  })
  ```
- `frontend-fitora/lib/api/http-client.ts` becomes a 20-line factory call.
- `admin-fitora/src/services/http-client.ts` becomes the same factory with `onSessionExpired: () => location.replace("/login")`.

### 6. Shared ESLint + tsconfig

- `packages/eslint-config/index.mjs` — flat config with all rules currently duplicated across `.eslintrc`-alikes.
- `packages/tsconfig/base.json` — shared strict TS options; each app extends and only overrides `paths`, `types`, `include`.

## What NOT to move

- **Prisma schema / migrations** stay in `api-ts-prisma/prisma/`.
- **`messages/en.json` + `messages/ms.json`** stay in `frontend-fitora/`. Admin has its own copy — moving to shared is a separate design decision (see `.cursor/rules/frontend-nextjs.mdc` — user-visible strings).
- **`components/`** stay per-app. Design system extraction is out of scope.

## Verification

After each step, all three CI jobs (`api`, `frontend-fitora`, `admin-fitora`) must stay green. After step 3, run a Railway deploy and both Vercel deploys to a preview branch before merging.
