---
title: "M4-06 · Playwright e2e of the hero flow replaying recorded responses (`pnpm test:e2e`, no keys)"
milestone: "M4 · Cleanup & Hardening"
labels: ["eval"]
blocked_by: ["M3-GATE"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-06", "P-07", "P-10"]
---

## Context

Execution is judged as "a judge can run it from the README", and judges may have no Analyst key.
**ADR 0011** gives three run paths; this ticket is path 3: `pnpm test:e2e` runs the real app end to
end, replaying **recorded real responses** with **no keys**. It is not a product demo mode: the
product code is unchanged and only its vendor base URLs point at a local replay server (data
policy; `DATA_MODE=fixtures` was rejected). It also guards the hero flow against regressions.

## Scope

- `tests/e2e/replay-server.ts`: a local HTTP server.
  - Serves recorded responses from `tests/fixtures/helius/` and `tests/fixtures/coingecko/`, keyed by
    method + path + normalised params (JSON-RPC: method + params).
  - Any unrecorded request returns 599 and fails the run, listing the request: no silent gaps.
  - Strips nothing from the fixtures, which already contain no keys.
  - Records request counts and rates per vendor (M4-07 reuses this).
- `playwright.config.ts` `webServer`:
  - starts the replay server and the app
  - `COINGECKO_BASE_URL` and `SOLANA_RPC_URL` point at the replay server
  - `COINGECKO_API_KEY` and `HELIUS_API_KEY` stay **unset**
  - the database is the local docker Postgres (the M0-02 compose service), migrated fresh by the webServer command
- Hero wallet: the pump.fun trader `3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj` (a real public wallet; its
  Koinly fixture is its own import), not the demo wallet (owner decision 2026-12-08, BL-01 7507301085).
- Fixture completeness: record any missing responses for the hero wallet's full scan through the
  adapters (live key, once), and commit them under the fixture dirs. Responses only, never keys;
  `check-no-secrets.sh` runs over them.
- `tests/e2e/hero.spec.ts`, the storyboard path:
  1. paste the hero wallet → progress → complete
  2. fix list with tiers
  3. open a receipt (tier `own_fill` with the CoinGecko trade link)
  4. switch to INR, then BRL
  5. an `implied_fill` and a `candle` event visible
  6. drop the Koinly fixture → matched highlight
  7. dead token record page
  8. Koinly Custom Prices download (content checked) and the generic JSON export
  9. cleanup page shows the plan and simulates (from replayed `simulateTransaction`); no signing
- Fold M3-06's `tests/e2e/a11y.spec.ts` into the keyless run.
- `package.json` script `test:e2e` (the name `landing-checks.sh` already calls). A CI job on pushes
  to `main` runs it, kept off the PR fast path. It must stay under 5 minutes.

## Out of scope

- Signing transactions: proven in LiteSVM (M4-02) and on devnet (M4-03).
- Load and concurrency: M4-07.
- Writing the README run-path text: M5-02.

## Acceptance Criteria

- [ ] `env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm test:e2e` passes on a machine with no `.env` key values
- [ ] The replay server reports 0 unrecorded requests and 0 requests to real vendor hosts (its summary log is posted on the issue)
- [ ] Removing one fixture makes the run fail with a 599 naming that request (shown on the issue, then restored)
- [ ] `hero.spec.ts` covers all nine steps in Scope; `a11y.spec.ts` has 0 serious/critical violations
- [ ] `git grep -nE "DATA_MODE|DEMO_MODE|isReplay|process\.env\.PLAYWRIGHT" src` prints nothing (no test switch in the product)
- [ ] `./scripts/check-no-secrets.sh` and `gitleaks` pass over the new fixtures
- [ ] The CI job runs on `main` and finishes in < 5 min (run link on the issue)

## Deliverables

- `tests/e2e/replay-server.ts`, `tests/e2e/hero.spec.ts`, `playwright.config.ts`
- New fixtures under `tests/fixtures/{helius,coingecko}/`
- The `test:e2e` script and the CI job in `.github/workflows/ci.yml`

## Validation Gate

```bash
set -euo pipefail
! git grep -nE "DATA_MODE|DEMO_MODE|isReplay|process\.env\.PLAYWRIGHT" src || exit 1
./scripts/check-no-secrets.sh
gitleaks dir tests/fixtures --redact --no-banner
make down || true
docker compose up -d postgres          # DB only; Playwright's webServer starts the app (M0-02 compose)
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm test:e2e 2>&1 | tee "$TMPDIR/m4-06-e2e.txt"
grep -E "unrecorded: 0" "$TMPDIR/m4-06-e2e.txt"
```

## Handoff

- **M4-07** reuses `replay-server.ts` (rate counters, injected 429s and outages).
- **M5-02** documents run path 3 with this exact command.
- **M5-GATE** runs it from a clean clone.
