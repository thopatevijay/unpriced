---
title: "M0-08 · Observability baseline: pino with scanId, Sentry, health route"
milestone: "M0 · Recon & Bootstrap"
labels: ["infra"]
blocked_by: ["M0-07"]
estimate: "2h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-16", "P-17", "P-18", "P-19"]
---

## Context

During judging week nobody watches the logs live. When a judge's scan fails, the only way to know
is an error in Sentry with the `scanId` that ties it to the logs. **Execution** depends on the
hosted app staying up, and the SLO (95% of ≤ 2k-transaction scans within 3 minutes) and CoinGecko
credit alerts in M4-08 need this plumbing in place first. Logs must never carry an API key, a raw
response body or a Koinly row (security model, ADR 0009).

## Scope

- `src/adapters/logging/logger.ts`: pino 10.4.0 JSON logger; `logger.child({ scanId, step })`;
  redaction paths for `*.apiKey`, `*.api_key`, `headers.authorization`, `headers["x-cg-pro-api-key"]`,
  `*.body`, any `url` query `api-key`; level from `LOG_LEVEL` default `info`
- Sentry for Next.js (`@sentry/nextjs`, current version from `npm view` recorded in `PROJECT.md` §4):
  `instrumentation.ts`, `instrumentation-client.ts`, `sentry.server.config.ts`; DSN from
  `SENTRY_DSN`; source maps uploaded at build with `SENTRY_AUTH_TOKEN` (build-time only);
  `beforeSend` scrubs the same fields as the logger; `sendDefaultPii: false`
- `GET /api/health`: `{ status, version (git sha), db: "ok"|"down" }` with a 2 s DB timeout
  (`select 1` through `src/db/client.ts`); `200` when healthy, `503` when the DB is down; no secrets
  or connection strings in the body
- `GET /api/internal/sentry-test` guarded by `Authorization: Bearer $CRON_SECRET` that throws a
  tagged test error, to prove Sentry receives events from production
- A vitest test proving the redaction (a log line with a fake key value and a body contains neither)

## Out of scope

- SLO metrics and alerts: M4-08
- CoinGecko credit alerts: M4-05
- Per-scan metrics (calls, duration, tier mix): M1-02 / M2-06

## Acceptance Criteria

- [ ] `pnpm vitest run src/adapters/logging` passes, including the redaction test with canary values
- [ ] `GET /api/health` on production returns `200` with `db: "ok"`; pointed at a stopped local Postgres it returns `503` within 3 s
- [ ] A test error triggered on production appears in the Sentry project tagged with `environment=production` (event id recorded in `docs/recon/infra.md`)
- [ ] The production client bundle contains neither `SENTRY_AUTH_TOKEN` nor any server key name's value (`./scripts/check-no-secrets.sh` + bundle grep)

## Deliverables

- `src/adapters/logging/logger.ts`, `src/adapters/logging/logger.test.ts`
- `instrumentation.ts`, `instrumentation-client.ts`, `sentry.server.config.ts`, `next.config.ts` (Sentry wrap)
- `src/app/api/health/route.ts`, `src/app/api/internal/sentry-test/route.ts`

## Validation Gate

```bash
set -e
pnpm vitest run src/adapters/logging
PROD_URL=$(grep -m1 -oE 'https://[a-z0-9.-]+\.vercel\.app' .dev-refs.md)
curl -sf "$PROD_URL/api/health" | tee "$TMPDIR/health.json" | jq -e '.status=="ok" and .db=="ok"'
! grep -qiE 'postgres(ql)?://|neon\.tech' "$TMPDIR/health.json" || exit 1
test "$(curl -s -o /dev/null -w '%{http_code}' "$PROD_URL/api/internal/sentry-test")" = "401"
pnpm build > "$TMPDIR/build.log" 2>&1
! grep -rqE 'sntrys_|SENTRY_AUTH_TOKEN' .next/static || exit 1
./scripts/check-no-secrets.sh
```

## Handoff

- **M1-02 / M1-03** create the scan logger with `logger.child({ scanId, step })` and rely on Sentry capturing step failures.
- **M4-08** builds SLO metrics and Sentry alerts on this setup.
- **M0-GATE** checks `/api/health` on production.
