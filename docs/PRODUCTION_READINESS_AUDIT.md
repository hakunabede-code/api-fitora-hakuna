# API Production Readiness Audit (`api-ts-prisma`)

This document summarizes scalability, performance, reliability, and security findings for the backend API.

## Executive Summary

Current status: **good foundation, not fully production-hardened**.

Strengths:
- Clear route/service layering with Hono + Prisma.
- Solid auth endpoint coverage.
- Structured response envelope and validation usage.

Highest-priority risks:
- Rate limiting trust/fail-open behavior.
- Relaxed DB TLS verification in runtime connection config.
- Query scalability gaps for leaderboard/feed/history paths.

---

## Severity-Ranked Findings

## Critical

### 1) Rate limiting can be bypassed and fails open
- File: `src/middleware/rateLimit.middleware.ts`
- Evidence:
  - Uses `x-forwarded-for` directly as identifier.
  - On limiter errors, middleware continues (`await next()` in catch).
- Risk: attacker can spoof IP, and outages disable protection.
- Recommendation:
  - Trust only verified proxy headers (`cf-connecting-ip`/platform header).
  - Fail closed for auth-sensitive routes (`/auth/*`).
  - Emit alert/metric when limiter backend is degraded.

### 2) Supabase DB TLS verification relaxed
- File: `src/config/db.ts`
- Evidence: `ssl: { rejectUnauthorized: false }` for Supabase connections.
- Risk: weakens transport trust guarantees.
- Recommendation:
  - Use strict TLS validation in production with trusted CA/cert chain.
  - Keep relaxed mode only for local/dev via explicit env flag.

## High

### 3) Query scalability risks in leaderboard/feed
- Files:
  - `src/services/leaderboard.service.ts`
  - `src/services/posts.service.ts`
  - `src/services/activities.service.ts`
  - `prisma/schema.prisma` / migration SQL
- Risk: expensive scans, in-memory sorting/ranking, slower p95 as volume grows.
- Recommendation:
  - Push ranking/ordering to DB with efficient aggregate + limit.
  - Add indexes for global sort/filter patterns:
    - posts by `createdAt`
    - activities by `(isPublic, startedAt)`
  - Consider materialized rollups for leaderboard windows.

### 4) N+1 external auth lookups
- File: `src/services/auth/enrichAuthUser.ts`
- Risk: latency and external dependency pressure scale with list size.
- Recommendation:
  - Prefer DB-backed user snapshots for feed/list surfaces.
  - Batch/cache external auth lookups where unavoidable.

### 5) Multi-step writes not consistently atomic
- Files:
  - `src/services/posts.service.ts`
  - `src/services/documents.service.ts`
- Risk: partial-failure states and race conditions.
- Recommendation:
  - Wrap DB operations in transactions where possible.
  - Catch unique conflicts deterministically (e.g., Prisma `P2002`).
  - Use compensating async cleanup for storage side effects.

## Medium

### 6) Weekly stats history query amplification
- File: `src/services/weeklyStats.service.ts`
- Risk: many DB round-trips for larger history windows.
- Recommendation:
  - Fetch in set-based range queries and aggregate in DB.

### 7) Auth middleware performs remote verification each request
- File: `src/middleware/auth.middleware.ts`
- Risk: external call dependency on request hot path.
- Recommendation:
  - Prefer local JWT verify (JWKS cache), fallback remote checks for edge cases.

### 8) Observability coverage limited for successful traffic
- Files: `src/middleware/httpLogger.middleware.ts`, logger config.
- Risk: weak baseline for latency and capacity planning.
- Recommendation:
  - Add metrics (RPS, p95/p99 latency, error rate, limiter deny rate).
  - Keep structured logs with centralized sink.

## Low / Hardening

### 9) Production migration workflow should be explicit
- File: `package.json` scripts
- Recommendation:
  - Add `db:migrate:deploy` (`prisma migrate deploy`).
  - Document release sequence and rollback playbook.

### 10) Idempotency middleware exists but not widely wired
- Recommendation:
  - Apply idempotency keys to critical write endpoints.

---

## Target Architecture (API)

- **Security:** trusted client IP strategy + strict TLS + fail-safe auth limits.
- **Data access:** index-backed queries, set-based aggregation, transaction discipline.
- **Runtime:** resilient middleware behavior under dependency outages.
- **Ops:** strong metrics/tracing/logging and deploy-safe migrations.

---

## 2-Week Remediation Plan

### Week 1 (security + reliability)
1. Harden rate limiter identifier and failure behavior.
2. Make TLS verification strict for production DB connections.
3. Add `db:migrate:deploy` script and release docs.
4. Add structured limiter/auth failure metrics.

### Week 2 (performance + scalability)
1. Add missing indexes for feed/activities/list paths.
2. Refactor leaderboard/week-history to set-based DB queries.
3. Reduce N+1 auth enrichment in list APIs.
4. Add transaction boundaries for critical multi-step writes.

---

## Done Criteria

- Auth-sensitive routes are protected even during limiter degradation.
- DB connections use production-grade TLS validation.
- Hot endpoints have index-backed query plans.
- p95 latency and error-rate metrics available by endpoint.
- Deploy process uses migration deploy workflow safely.
