#!/bin/sh
set -e

# Railway Postgres: internal URL is often DATABASE_PRIVATE_URL, not DATABASE_URL.
if [ -z "$DATABASE_URL" ] && [ -n "$DATABASE_PRIVATE_URL" ]; then
  export DATABASE_URL="$DATABASE_PRIVATE_URL"
fi

# Single direct URL (Railway Postgres) — use for migrations when DIRECT_URL unset.
if [ -z "$DIRECT_URL" ] && [ -z "$DATABASE_URL_DIRECT" ] && [ -n "$DATABASE_URL" ]; then
  export DIRECT_URL="$DATABASE_URL"
fi

if [ -z "$DATABASE_URL" ] && [ -z "$DIRECT_URL" ] && [ -z "$DATABASE_URL_DIRECT" ]; then
  echo "ERROR: No database URL configured."
  echo ""
  echo "Supabase (recommended for this project):"
  echo "  DATABASE_URL = pooler URL (port 6543, ?pgbouncer=true)"
  echo "  DIRECT_URL   = direct URL (port 5432)"
  echo ""
  echo "Railway Postgres: link the Postgres service and set DATABASE_URL to"
  echo "  \${{Postgres.DATABASE_URL}} or ensure DATABASE_PRIVATE_URL is injected."
  echo ""
  echo "See api-ts-prisma/.env.production.example for the full variable list."
  exit 1
fi

case "${DATABASE_URL}${DIRECT_URL}${DATABASE_URL_DIRECT}" in
  *127.0.0.1:5432/build*)
    echo "ERROR: Database URL is still the Docker build placeholder."
    echo "Set real DATABASE_URL / DIRECT_URL in your deployment environment variables."
    exit 1
    ;;
esac

if [ "$SKIP_MIGRATIONS" != "true" ]; then
  echo "Running prisma migrate deploy..."
  npx prisma migrate deploy
fi

exec node dist/server.js
