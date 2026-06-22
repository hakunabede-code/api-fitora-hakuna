#!/bin/sh
set -e

if [ -z "$DATABASE_URL" ] && [ -z "$DIRECT_URL" ] && [ -z "$DATABASE_URL_DIRECT" ]; then
  echo "ERROR: DATABASE_URL is required."
  echo "Set DATABASE_URL (Supabase pooler, port 6543) and DIRECT_URL (direct Postgres, port 5432) in your deployment environment."
  exit 1
fi

if [ "$SKIP_MIGRATIONS" != "true" ]; then
  echo "Running prisma migrate deploy..."
  npx prisma migrate deploy
fi

exec node dist/server.js
