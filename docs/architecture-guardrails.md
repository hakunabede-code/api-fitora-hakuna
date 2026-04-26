# Architecture Guardrails

## Route Checklist (must pass before merge)

For every new/changed endpoint:

1. Validation
   - Zod schema exists for `body`, `params`, and `query` as needed.
   - Validation errors return the standard API error shape.
2. Auth/Authz
   - `authenticate` middleware applied for protected routes.
   - Resource authorization checks done in service layer.
3. Idempotency
   - Mutation routes support `Idempotency-Key` and safe replay.
4. Transaction Safety
   - Multi-step write flows use `prisma.$transaction`.
   - Unique conflict (`P2002`) handled explicitly where expected.
5. Pagination and Performance
   - List endpoints define stable ordering.
   - High-volume reads use supporting indexes.
6. Observability
   - Success/failure request logging includes `requestId`.
   - Service-level warnings/errors use structured logger.

## Migration Preflight

Before running migrations in production:

1. Verify duplicate-risk constraints
   - Run checks for columns about to become `UNIQUE`/`NOT NULL`.
2. Shadow DB safety
   - Ensure migration works in shadow DB (`prisma migrate dev`).
3. Rollout safety
   - Prefer online index strategy for large tables.
4. Backfill determinism
   - Backfills must be deterministic and collision-safe.
5. Realtime + RLS compatibility
   - Validate policies and publication assumptions in non-local env.

## Regression Contract Tests

Recommended minimum contract tests:

1. Error shape regression for `400/401/403/404/409/422/500`.
2. Idempotency replay behavior for key mutation routes.
3. Authz checks for cross-user access on posts/messages/follows.
4. Visibility constraints (`PUBLIC/FRIENDS/PRIVATE`) end-to-end.
5. Pagination stability under concurrent writes.
