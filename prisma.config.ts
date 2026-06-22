import 'dotenv/config'
import { defineConfig } from 'prisma/config'

/** True when Prisma only needs a schema URL (no live DB), e.g. Docker image build. */
function isPrismaGenerateOnly(): boolean {
  return process.argv.some((arg) => arg === 'generate' || arg.endsWith('/generate'))
}

/**
 * Migrations prefer a direct Postgres URL (`DIRECT_URL` or `DATABASE_URL_DIRECT`).
 * Falls back to `DATABASE_URL`. A localhost placeholder is used only for
 * `prisma generate` during Docker/Fly build when no DB secrets exist yet.
 */
function resolveDatasourceUrl(): string {
  const direct = process.env.DIRECT_URL?.trim()
  if (direct) return direct
  const urlDirect = process.env.DATABASE_URL_DIRECT?.trim()
  if (urlDirect) return urlDirect
  const pooled = process.env.DATABASE_URL?.trim()
  if (pooled) return pooled

  if (isPrismaGenerateOnly()) {
    return 'postgresql://build:build@127.0.0.1:5432/build'
  }

  throw new Error(
    'DATABASE_URL is not set. Add DATABASE_URL (runtime pooler) and DIRECT_URL (direct Postgres for migrations) ' +
      'to your deployment platform environment variables before starting the container or running migrations.',
  )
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
