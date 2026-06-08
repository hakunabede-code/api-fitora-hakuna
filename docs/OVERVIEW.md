# FITORA — system overview

End-to-end architecture for the fullstack monorepo.

| Package | Docs |
|---------|------|
| **Backend** | [`ARCHITECTURE.md`](./ARCHITECTURE.md) |
| **Frontend** | [`../../frontend-fitora/docs/ARCHITECTURE.md`](../../frontend-fitora/docs/ARCHITECTURE.md) |
| **Standards** | [`AI_STANDARDS.md`](./AI_STANDARDS.md) |

## Monorepo layout

| Area | Path | Role |
|------|------|------|
| API | `api-ts-prisma/` | Hono + Prisma 7 + PostgreSQL + Supabase Auth + Redis |
| Web | `frontend-fitora/` | Next.js 16 + React 19 + next-intl + Serwist PWA |

**Source trees:** [`SOURCE_TREE.md`](./SOURCE_TREE.md)

## End-to-end diagram

```mermaid
flowchart TB
  subgraph fe [Next.js frontend]
    Pages[App Router pages]
    RQ[React Query]
    Axios[axios + authStore]
    SB[Supabase client]
  end
  subgraph be [Hono API]
    MW[Middleware]
    Ctrl[Controllers]
    Svc[Services]
  end
  subgraph data [Infrastructure]
    Prisma[(PostgreSQL via Prisma)]
    Redis[(Upstash Redis)]
    SupaAuth[Supabase Auth]
    Storage[Supabase Storage]
    Email[Resend]
  end
  Pages --> RQ --> Axios
  Pages --> SB
  Axios -->|"Bearer + cookies"| MW
  MW --> Ctrl --> Svc
  Svc --> Prisma
  Svc --> Redis
  MW --> SupaAuth
  Svc --> Storage
  Svc --> Email
```

**API base path:** `{APP_URL}/api/v1` · **Frontend env:** `NEXT_PUBLIC_API_URL` + `/api/v1` prefix
