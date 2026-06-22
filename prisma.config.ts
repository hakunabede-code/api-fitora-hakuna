/// <reference types="node" />

import 'dotenv/config'
import { defineConfig } from 'prisma/config'

/**
 * Migrations prefer a direct Postgres URL (`DIRECT_URL` or `DATABASE_URL_DIRECT`).
 * Falls back to `DATABASE_URL`, then a localhost placeholder so `prisma generate`
 * succeeds in CI/build when no DB secrets are injected yet.
 */
function resolveDatasourceUrl(): string {
  const direct = process.env.DIRECT_URL?.trim()
  if (direct) return direct

  const urlDirect = process.env.DATABASE_URL_DIRECT?.trim()
  if (urlDirect) return urlDirect

  const pooled = process.env.DATABASE_URL?.trim()
  if (pooled) return pooled

  return 'postgresql://build:build@127.0.0.1:5432/build'
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: resolveDatasourceUrl(),
  },
})
