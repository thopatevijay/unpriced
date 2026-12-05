#!/usr/bin/env bash
# One idempotent setup for a fresh clone (engineering standards §3.12). Safe to re-run: it detects
# before it acts, so a second run changes nothing. It never prints a secret value: every CLI that can
# print a connection string or key has its output discarded or parsed for non-secret fields only.
#
#   bash scripts/setup.sh
#
# Overrides (all optional): VERCEL_PROJECT (default unpriced), NEON_PROJECT_ID, NEON_PROJECT_NAME
# (default unpriced), NEON_ORG_ID. The Neon project is resolved by NEON_PROJECT_ID, then by the
# "Neon project id" line in .dev-refs.md, then by name; a project is created only when none is found.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

# Global pnpm bin (neonctl, vercel) is often missing from non-login shells.
for d in "${PNPM_HOME:-}" "$HOME/Library/pnpm" "$HOME/.local/share/pnpm"; do
  if [ -n "$d" ] && [ -d "$d" ]; then PATH="$d:$PATH"; fi
done

VERCEL_PROJECT="${VERCEL_PROJECT:-unpriced}"
NEON_PROJECT_NAME="${NEON_PROJECT_NAME:-unpriced}"
NEON_DEV_BRANCH="dev"
# Required in Vercel Production and Development; SENTRY_AUTH_TOKEN in Production only (never Preview).
# Every other .env.example key is optional (limits and overrides have defaults in code).
REQUIRED_BOTH="COINGECKO_API_KEY COINGECKO_BASE_URL HELIUS_API_KEY CRON_SECRET DATABASE_URL DATABASE_URL_UNPOOLED SENTRY_DSN SENTRY_ORG SENTRY_PROJECT"
REQUIRED_PRODUCTION_ONLY="SENTRY_AUTH_TOKEN"

fail=0
say() { printf '%s\n' "$*"; }
need() { command -v "$1" >/dev/null 2>&1 || { say "setup: missing tool '$1' ($2)"; exit 1; }; }
need jq "brew install jq"
need vercel "pnpm add -g vercel && vercel login"
need neonctl "pnpm add -g neonctl && neonctl auth"
need docker "Docker Desktop"

# --- 1. Vercel project ---------------------------------------------------------------------------
if [ -f .vercel/project.json ]; then
  say "vercel: project present ($(jq -r '.projectName // "name not recorded"' .vercel/project.json)), nothing to do"
else
  gitignore_before=$(cat .gitignore)
  vercel link --yes --project "$VERCEL_PROJECT" >/dev/null 2>&1 || { say "vercel: link failed (run 'vercel login')"; exit 1; }
  # `vercel link` may append `.vercel` / `.env*` to .gitignore; `.env*` would re-ignore .env.example.
  [ "$(cat .gitignore)" = "$gitignore_before" ] || printf '%s\n' "$gitignore_before" > .gitignore
  say "vercel: project linked ($VERCEL_PROJECT)"
fi

# --- 2. Neon project and dev branch --------------------------------------------------------------
vercel_keys() { vercel env ls "$1" --format json 2>/dev/null | jq -r '.envs[].key' | sort -u; }
PROD_KEYS=$(vercel_keys production)
DEV_KEYS=$(vercel_keys development)

if printf '%s\n%s\n' "$PROD_KEYS" "$DEV_KEYS" | grep -qxE 'NEON_PROJECT_ID|PGHOST|POSTGRES_URL'; then
  say "neon: source = Vercel Marketplace integration (its env vars are present)"
else
  say "neon: source = neonctl, existing project expected"
fi

org_args=()
if [ -n "${NEON_ORG_ID:-}" ]; then
  org_args=(--org-id "$NEON_ORG_ID")
else
  orgs=$(neonctl orgs list -o json </dev/null 2>/dev/null | jq -r '.[].id' || true)
  if [ "$(printf '%s' "$orgs" | grep -c .)" = 1 ]; then org_args=(--org-id "$orgs"); fi
fi

project_id="${NEON_PROJECT_ID:-}"
if [ -z "$project_id" ] && [ -f .dev-refs.md ]; then
  # shellcheck disable=SC2016  # the backticks are literal markdown, not command substitution
  project_id=$(grep -m1 -oE 'Neon project id[^`]*`[a-z0-9-]+`' .dev-refs.md | grep -oE '`[a-z0-9-]+`' | tr -d '`' || true)
fi
if [ -z "$project_id" ]; then
  project_id=$(neonctl projects list "${org_args[@]}" -o json </dev/null 2>/dev/null \
    | jq -r --arg n "$NEON_PROJECT_NAME" '(if type=="object" then .projects else . end)[] | select(.name==$n) | .id' | head -1)
fi
if [ -n "$project_id" ]; then
  neonctl projects get "$project_id" -o json </dev/null >/dev/null 2>&1 \
    || { say "neon: project $project_id not reachable (check 'neonctl auth' and NEON_PROJECT_ID)"; exit 1; }
  say "neon: project present ($project_id), nothing to do"
elif printf '%s\n' "$PROD_KEYS" | grep -qx DATABASE_URL; then
  # A database is already wired to Vercel: never create a second project next to it.
  say "neon: Vercel Production already has DATABASE_URL but no Neon project was resolved;"
  say "neon: set NEON_PROJECT_ID or add 'Neon project id \`<id>\`' to .dev-refs.md, then re-run"
  exit 1
else
  # The create output holds a connection string: parse the id, discard the rest.
  project_id=$(neonctl projects create --name "$NEON_PROJECT_NAME" "${org_args[@]}" -o json </dev/null 2>/dev/null | jq -r '.project.id')
  [ -n "$project_id" ] && [ "$project_id" != null ] || { say "neon: project creation failed"; exit 1; }
  say "neon: project created ($project_id); record it in .dev-refs.md as: Neon project id \`$project_id\`"
fi

if neonctl branches list --project-id "$project_id" -o json </dev/null 2>/dev/null | jq -e --arg b "$NEON_DEV_BRANCH" 'any(.[]; .name==$b)' >/dev/null; then
  say "neon: branch '$NEON_DEV_BRANCH' present, nothing to do"
else
  neonctl branches create --project-id "$project_id" --name "$NEON_DEV_BRANCH" -o json </dev/null >/dev/null 2>&1 \
    || { say "neon: branch creation failed"; exit 1; }
  say "neon: branch '$NEON_DEV_BRANCH' created"
fi

# --- 3. Vercel environment variables (names only) ------------------------------------------------
example_keys=$(grep -oE '^[A-Z][A-Z0-9_]*=' .env.example | tr -d '=' | sort -u)
for env in production development; do
  have=$PROD_KEYS; [ "$env" = development ] && have=$DEV_KEYS
  required=$REQUIRED_BOTH; [ "$env" = production ] && required="$required $REQUIRED_PRODUCTION_ONLY"
  missing_required=""; missing_optional=""
  for k in $example_keys; do
    printf '%s\n' "$have" | grep -qx "$k" && continue
    if [ "$env" = development ] && printf ' %s ' "$REQUIRED_PRODUCTION_ONLY" | grep -q " $k "; then continue; fi
    if printf ' %s ' "$required" | grep -q " $k "; then missing_required="$missing_required $k"; else missing_optional="$missing_optional $k"; fi
  done
  if [ -n "$missing_required" ]; then say "vercel env ($env): MISSING required:$missing_required"; fail=1
  else say "vercel env ($env): all required keys present"; fi
  [ -z "$missing_optional" ] || say "vercel env ($env): not set, code defaults apply:$missing_optional"
done

# --- 4. Docker for `make up` ---------------------------------------------------------------------
if docker info >/dev/null 2>&1; then say "docker: daemon running"; else say "docker: daemon NOT running (start Docker Desktop)"; fail=1; fi
if docker compose --env-file /dev/null config -q >/dev/null 2>&1; then say "docker: docker-compose.yml valid"
else say "docker: docker-compose.yml INVALID"; fail=1; fi
# Compose also reads .env for interpolation and rejects lines it cannot parse. Warn without printing.
if [ -f .env ] && ! docker compose config -q >/dev/null 2>&1; then
  say "docker: WARNING docker compose cannot parse .env; fix that line (run 'docker compose config -q' yourself)"
fi

if [ "$fail" = 0 ]; then say "setup: ok"; else say "setup: incomplete (see lines above)"; fi
exit "$fail"
