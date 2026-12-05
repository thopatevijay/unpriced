#!/usr/bin/env bash
# Vercel build command (vercel.json). Production migrations run here and nowhere else: never by hand
# from a laptop (CLAUDE.md standing approval 4). Preview builds have no env vars by design, so they
# skip the migration and build only. Never prints a connection string.
set -euo pipefail

if [ "${VERCEL_ENV:-}" = "production" ]; then
  # Log only the endpoint label (e.g. ep-xxx), never the URL, so the log shows which branch was migrated.
  target=$(node -e 'try { console.log(new URL(process.env.DATABASE_URL_UNPOOLED).hostname.split(".")[0]) } catch { console.log("unparseable") }')
  echo "vercel-build: VERCEL_ENV=production, running db:migrate against the production database (endpoint $target)"
  pnpm run db:migrate
  echo "vercel-build: db:migrate finished"
else
  echo "vercel-build: VERCEL_ENV=${VERCEL_ENV:-unset}, skipping db:migrate (production only)"
fi

pnpm run build
