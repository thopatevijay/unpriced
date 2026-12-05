---
title: "M0-02 · Repo bootstrap: Next.js 16.5, pnpm, ESLint core boundary, tsc, vitest, CI, gitleaks, MIT, Makefile + docker Postgres"
milestone: "M0 · Recon & Bootstrap"
labels: ["infra", "critical"]
blocked_by: ["M0-00"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-10"]
---

## Context

**Execution** is scored as "a judge can run it from the README". That starts with a repo that
installs, type-checks, tests and runs locally with one command, and a CI that keeps it so on every
PR. The ESLint import boundary on `src/core` enforces the architecture rule that the domain core
imports no framework, SDK or I/O (ADR 0001), and gitleaks in CI guards the "leaked API key"
disqualifier from the first commit.

## Scope

- Next.js 16.5.0 App Router app with React 19.3.1, TypeScript strict, pnpm 10 (`packageManager`
  field), Node 24 (`engines`, `.nvmrc`). Lockfile committed. Versions pinned exactly as in
  `PROJECT.md` §4; any package not pinned there is checked with `npm view <pkg> version` on the day
  and recorded in the PR
- Folders: `src/core/` (pure domain), `src/adapters/`, `src/app/`, `src/workflows/`, `src/db/`,
  `tests/fixtures/`, `tests/e2e/`
- ESLint flat config: `no-restricted-imports` (or `import/no-restricted-paths`) so files under
  `src/core/**` cannot import `next`, `react`, `@coingecko/*`, `@solana/*`, `drizzle-orm`,
  `@neondatabase/*`, `pino`, `node:fs`, `node:net`, `fetch` wrappers, or anything in `src/adapters`/`src/app`
- `tsc --noEmit` typecheck; vitest 5.1.2 with one passing test in `src/core`
- Scripts: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm check` (all three, ≤ 2 min locally)
- `.github/workflows/ci.yml`: install with pnpm store cache keyed on the lockfile, lint, typecheck,
  test, gitleaks; target ≤ 5 min; no secrets needed
- `Makefile`: `make up` (docker compose Postgres 17 + `pnpm dev`), `make down`, `make check`;
  `docker-compose.yml` with a local Postgres and a healthcheck. Local `DATABASE_URL` documented in
  `.env.example` comments only (no value change)
- `LICENSE` (MIT, already present) kept; `README.md` gets a minimal "Develop" section
- `.gitleaks.toml` if the default config needs an allowlist for fixture paths (no blanket ignores)

## Out of scope

- Drizzle schema and migrations pipeline: M0-07 (tables: M1-01)
- Vercel/Neon resources and deploys: M0-07
- Logging and Sentry: M0-08
- Playwright setup: M4-06
- Creating the GitHub repo (done by `/kickoff`)

## Acceptance Criteria

- [ ] `pnpm install --frozen-lockfile && pnpm check` passes on a clean clone
- [ ] A file in `src/core` that imports `next/server` (or `drizzle-orm`) makes `pnpm lint` fail (proved with a temp file, then removed)
- [ ] `make up` starts Postgres (healthy) and the dev server answers `200` on `/`; `make down` stops both
- [ ] CI runs on a PR, uses the pnpm cache on the second run, and passes in ≤ 5 min
- [ ] gitleaks runs in CI and locally (`gitleaks detect --no-banner`) with zero findings
- [ ] `PROJECT.md` §4 versions match `package.json` exactly

## Deliverables

- `package.json`, `pnpm-lock.yaml`, `.nvmrc`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `vitest.config.ts`
- `src/core/`, `src/adapters/`, `src/app/` (layout + page), `src/workflows/`, `src/db/`
- `.github/workflows/ci.yml`, `Makefile`, `docker-compose.yml`, `.gitleaks.toml` (if needed), `README.md` "Develop" section

## Validation Gate

```bash
set -e
pnpm install --frozen-lockfile
pnpm check
printf "import { NextResponse } from 'next/server';\nexport const x = NextResponse;\n" > src/core/__boundary_probe.ts
if pnpm lint >"$TMPDIR/lint.out" 2>&1; then echo "FAIL: core boundary not enforced"; rm src/core/__boundary_probe.ts; exit 1; fi
rm src/core/__boundary_probe.ts
make up >"$TMPDIR/up.log" 2>&1 &
for i in $(seq 1 60); do curl -sf -o /dev/null http://localhost:3000/ && break; sleep 2; done
curl -sf -o /dev/null -w '%{http_code}\n' http://localhost:3000/
make down
gitleaks detect --no-banner --redact
node -e "const p=require('./package.json');if(p.dependencies.next!=='16.5.0')process.exit(1)"
```

## Handoff

- **M0-07** adds Drizzle, the migrations pipeline and Vercel on top of this scaffold.
- **M0-08** adds pino and Sentry under `src/adapters/`.
- **M0-03 / M0-04** put their recording scripts and fixture replay tests in this repo; they need `pnpm test` working.
- **Every later ticket** relies on the `src/core` boundary and `pnpm check`; `.github/workflows/ci.yml` is a hot file.
