---
title: "M0-07 · Infra: Neon project + dev branch, Vercel project, Workflow enabled, env, idempotent setup script, migrations pipeline, hello-world in production"
milestone: "M0 · Recon & Bootstrap"
labels: ["infra", "critical"]
blocked_by: ["M0-02"]
estimate: "4h"
resources: ["DEPLOY"]
needs: ["P-01", "P-02", "P-03", "P-04", "P-06", "P-10", "P-11", "P-12", "P-18", "P-19", "P-20", "P-32", "P-35", "P-36"]
---

## Context

The rubric requires a **live app link**, and **Execution** means it works when a judge opens it.
Proving the whole delivery path on day 1 (Vercel project, Neon database, Vercel Workflow,
environment variables, migrations, production deploy) removes the riskiest unknowns before any
product code depends on them (ADR 0002, ADR 0003). The setup is one idempotent script so a judge
or a fresh clone reaches the same state (engineering standards §3.12).

## Scope

- `scripts/setup.sh` (idempotent; safe to re-run; never prints a value):
  - links the Vercel project (`vercel link --yes`) if not linked
  - creates the Neon project and a `dev` branch with `neonctl` if missing (or detects a Vercel
    Marketplace Neon integration; record which in `docs/recon/infra.md`)
  - checks that every key in `.env.example` exists in the Vercel Production and Development
    environments (`vercel env ls`), and lists missing names only
  - checks Docker for `make up`
- Drizzle: `drizzle-orm` 0.45.4 + `drizzle-kit` 0.31.11 + `@neondatabase/serverless` (version
  checked with `npm view` and recorded in `PROJECT.md` §4, which says "verify in M0-02/M0"),
  `drizzle.config.ts`, `src/db/schema.ts` with one bootstrap table (`app_meta`, key/value) so the
  pipeline has something to migrate, `src/db/client.ts` (adapter, HTTP driver)
- Migrations pipeline: `pnpm db:generate`, `pnpm db:migrate` (uses `DATABASE_URL_UNPOOLED`);
  local runs target Docker Postgres or the Neon `dev` branch; **production migrations run only in
  the production deploy** (Vercel build command runs `pnpm db:migrate` when
  `VERCEL_ENV=production`), never by hand from a laptop
- Vercel Workflow: `workflow` 5.9.0 wired in `next.config.ts`; `src/workflows/hello.ts` with one
  `'use step'` that writes a timestamp to `app_meta`; started from `POST /api/internal/hello`
  guarded by `Authorization: Bearer $CRON_SECRET` (no public trigger; it spends Workflow events)
- Hello-world page at `/` showing the app name and the "Data by CoinGecko API" attribution
  placeholder in the footer
- Production deploy of `main` (standing approval from M0-00) and the URL recorded in `.dev-refs.md`

## Out of scope

- Product tables: M1-01
- Health route, pino, Sentry: M0-08
- BotID on `POST /api/scans`: M1-02
- CSP and `/api/rpc`: M4-01
- Retention cron: M4-04

## Acceptance Criteria

- [ ] `bash scripts/setup.sh` run twice in a row: the second run changes nothing and exits 0
- [ ] `pnpm db:migrate` applies cleanly to a fresh Docker Postgres and to the Neon `dev` branch; re-running is a no-op
- [ ] Production URL returns `200` on `/` and shows the attribution footer
- [ ] `POST /api/internal/hello` without the bearer returns `401`; with it, a Workflow run completes and `app_meta` holds its timestamp (checked through the Neon `dev` branch on a preview deploy, and once on production)
- [ ] The production build log shows `db:migrate` ran against production; no migration was run by hand
- [ ] `.dev-refs.md` (gitignored) records the Vercel project, production URL, Neon project and branch names (no secrets)

## Deliverables

- `scripts/setup.sh`, `drizzle.config.ts`, `src/db/schema.ts`, `src/db/client.ts`, `drizzle/` migrations
- `src/workflows/hello.ts`, `src/app/api/internal/hello/route.ts`, `src/app/page.tsx`
- `next.config.ts` (Workflow), `vercel.json` or project build command, `package.json` scripts
- `.dev-refs.md` (gitignored), `docs/recon/infra.md` (gitignored)

## Validation Gate

```bash
set -e
bash scripts/setup.sh > "$TMPDIR/setup1.log" 2>&1
bash scripts/setup.sh > "$TMPDIR/setup2.log" 2>&1
grep -qiE 'created|linked' "$TMPDIR/setup2.log" && { echo "FAIL: not idempotent"; exit 1; } || true
PG_PORT=$((5432 + ${PORT_OFFSET:-0}))
PG_PORT=$PG_PORT docker compose up -d --wait postgres
DATABASE_URL_UNPOOLED=postgres://postgres:postgres@localhost:$PG_PORT/postgres pnpm db:migrate
DATABASE_URL_UNPOOLED=postgres://postgres:postgres@localhost:$PG_PORT/postgres pnpm db:migrate   # no-op
PROD_URL=$(grep -m1 -oE 'https://[a-z0-9.-]+\.vercel\.app' .dev-refs.md)
curl -sf -o "$TMPDIR/home.html" -w '%{http_code}\n' "$PROD_URL/"
grep -q 'Data by CoinGecko API' "$TMPDIR/home.html"
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$PROD_URL/api/internal/hello")" = "401"
./scripts/check-no-secrets.sh
```

## Handoff

- **M0-08** adds `/api/health` (DB check) and Sentry on this deployment.
- **M1-01** replaces the bootstrap schema with the product tables using this migrations pipeline.
- **M1-02** builds the scan workflow on the proven Workflow wiring; `src/workflows/hello.ts` may be deleted then.
- **M1-05 and every `DEPLOY` ticket** use the same production deploy path.
- **M0-GATE** needs the production URL from `.dev-refs.md`.
