# Source trees (fullstack-fitora)

Authoritative snapshots live next to each project (last refreshed **2026-05-22**):

| Area | Path | Format |
|------|------|--------|
| **Frontend** | [`../../frontend-fitora/docs/SOURCE_TREE.md`](../../frontend-fitora/docs/SOURCE_TREE.md) | Markdown tree + conventions |
| **Backend** | [`../BE_TREE_DETAILED.txt`](../BE_TREE_DETAILED.txt) | ASCII tree |

Top-level folders in this workspace:

```text
fullstack-fitora/
├─ api-ts-prisma/          Backend API (Hono, Prisma) — tree: BE_TREE_DETAILED.txt
├─ frontend-fitora/docs/   Frontend docs + SOURCE_TREE.md
├─ api-ts-prisma/docs/     Canonical docs (architecture, standards, …)
├─ .github/                CI / workflows (if present)
├─ .vscode/                Editor workspace settings (if present)
└─ .cursor/                Cursor IDE metadata (rules symlinked to api-ts-prisma/.cursor/rules/)
```

For backend architecture, see [`ARCHITECTURE.md`](./ARCHITECTURE.md). For frontend, see [`../../frontend-fitora/docs/ARCHITECTURE.md`](../../frontend-fitora/docs/ARCHITECTURE.md).

For coding standards, see [`AI_STANDARDS.md`](./AI_STANDARDS.md) and [`../.cursor/rules/`](../.cursor/rules/).

### Cross-cutting features (see project trees for file paths)

| Feature | Frontend | Backend |
|---------|----------|---------|
| **PWA / offline** | Serwist (`app/sw.ts`, `next.config.mjs`), `app/manifest.ts`, install UI | — |
| **Web push** | `components/pwa/web-push-*`, `lib/pwa/web-push-sync.ts`, `lib/api/push-api.ts` | `push.routes.ts`, `services/push/push.service.ts`, `PushSubscription` model |
| **Images (Supabase)** | `next.config.mjs` `images.unoptimized: true`; `user-avatar`, `supabase-or-img` | `storage/storage.service.ts`, Supabase public/signed URLs |
| **Chat / groups** | `chat/[roomId]/page.tsx`, `chat-virtual-message-list.tsx`, `lib/chat/*` | `messages.routes.ts`, `messages.service.ts`, `chat-inbox.service.ts` |
| **Trainer** | `account/become-trainer/*`, `trainer-dashboard/*`, `lib/api/trainer-api.ts` | `trainer.routes.ts`, `trainers.routes.ts`, `trainer.service.ts` |
| **Shell BFF** | `hooks/use-*-shell.ts`, `lib/api/app-shells-api.ts` | `*-shell.service.ts` (dashboard, feed, profile, …) |
| **Activity share PNG** | `app/api/share-image/[activityId]/route.tsx` | `GET /api/v1/activities/:id` (via server `fitora-api.ts`) |
