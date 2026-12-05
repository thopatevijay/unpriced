---
title: "M1-02 · Scan API + Workflow skeleton: POST/GET, state machine, server dedupe key, per-IP limit, BotID"
milestone: "M1 · Walking Skeleton"
labels: ["backend", "security", "critical"]
blocked_by: ["M1-01"]
estimate: "5h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-06", "P-10", "P-33"]
---

## Context

The scan is the product's core loop: paste a wallet, get a durable job. Execution is judged on a live app that works when judges hit it in the same week, so the endpoint must be idempotent, rate-limited and bot-protected from the first deploy (ADR 0009), and the job must survive retries (ADR 0002).

## Scope

- `src/core/scans/`: the state machine as a pure function (`queued → reading → pricing → recording → complete`; any running state → `waiting_for_data` → resumes at its checkpoint; any state → `failed` after retries). Illegal transitions throw. The `JobRunner` port (`start(scanId)`), with no second implementation (ADR 0002).
- `src/adapters/workflow/`: the Vercel Workflow (`workflow` 5.9) implementation of `JobRunner`.
- `src/workflows/scan.ts`: `'use workflow'` with coarse steps `read`, `price`, `record`, each a `'use step'` that loads the scan, checks the per-scan step ceiling (≤10 steps), transitions state and writes counters in one transaction. In this ticket `read`/`price`/`record` only transition state; M1-03 and M2-06 fill them.
- Route handlers (zod schemas shared in `src/core/scans/api-schemas.ts`; one error shape `{code, message}`):
  - `POST /api/scans` body `{wallet}`: validate a base58 32-byte Solana address; compute the server-derived dedupe key = sha256(wallet + matched-row hash (empty for now; M3-05 supplies it) + UTC day); if a non-expired scan with that key exists, return it (200) instead of starting another; else insert `queued`, start the workflow, return 202 `{id, status}`.
  - `GET /api/scans/:id`: status, coverage fields, counters; 404 with the error shape for unknown ids.
- Limits on `POST` only:
  - Generic Postgres token bucket in `src/adapters/db/rate-bucket.ts` (atomic `UPDATE … RETURNING` on `rate_buckets`), reused later by the Helius (M1-03) and CoinGecko (M2-02) buckets.
  - Per-IP: 5 scans/hour (key `ip:<sha256(ip)>`, never the raw IP) → 429 with `Retry-After`.
  - Global daily scan cap (a constant in `src/core/scans/limits.ts`) → 503 `{code:"daily_cap"}`.
  - Vercel BotID check on `POST /api/scans` (package version pinned from `npm view` at install; record it on the issue) → 403 `{code:"bot"}`.
- pino logs carry `scanId` and `step`; wallet addresses may be logged, IPs only hashed.

## Out of scope

- Reading history (M1-03); pricing steps (M2-06); recording step body (M3-01).
- Koinly matched-row hash input (M3-05); 24 h cached scan per wallet (M4-05); `/api/rpc` proxy and CSP (M4-01).

## Acceptance Criteria

- [ ] Unit tests cover every legal transition and reject at least 5 illegal ones (e.g. `complete → reading`).
- [ ] Integration test (docker Postgres, local Workflow world): `POST` with a valid wallet returns 202 and the scan reaches `complete` through `reading → pricing → recording` with `step_count ≤ 10`.
- [ ] Two `POST`s with the same wallet on the same UTC day return the same `id`; a different wallet returns a different id.
- [ ] An invalid address returns 400 `{code:"invalid_wallet", message}`; an unknown id returns 404 in the same shape.
- [ ] The 6th `POST` from one IP within an hour returns 429 with a `Retry-After` header (test with distinct wallets).
- [ ] Hitting the daily cap returns 503 `{code:"daily_cap"}` (test with the cap lowered via the test config).
- [ ] A request BotID classifies as a bot returns 403 (test through the BotID dev/test override); a human request passes.
- [ ] Scan ids are ≥26 chars and two consecutive ids share no predictable suffix (test asserts randomness bits are present).
- [ ] No raw IP appears in logs (test captures pino output).
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/scans/{state.ts,job-runner.ts,api-schemas.ts,limits.ts,ids.ts}`
- `src/adapters/workflow/`, `src/adapters/db/rate-bucket.ts`, `src/workflows/scan.ts`
- `src/app/api/scans/route.ts`, `src/app/api/scans/[id]/route.ts`
- `tests/unit/scans/*.test.ts`, `tests/integration/scan-api.test.ts`

## Validation Gate

```bash
set -euo pipefail
make up && pnpm db:migrate
pnpm vitest run tests/unit/scans tests/integration/scan-api.test.ts
pnpm dev > "$TMPDIR/m1-02-dev.log" 2>&1 & DEV=$!; trap 'kill $DEV' EXIT
for i in $(seq 1 30); do curl -sf localhost:3000/api/health >/dev/null && break; sleep 1; done
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/api/scans -H 'content-type: application/json' -d '{"wallet":"not-a-wallet"}' | grep -q 400
./scripts/landing-checks.sh
```

## Handoff

- M1-03 fills the `read` step and uses `rate-bucket.ts` for Helius. M2-06 fills `price`; M3-01 fills `record`. M1-05 calls `POST /api/scans` and polls `GET /api/scans/:id`. M3-05 passes the matched-row hash into the dedupe key. Post the error codes list and the BotID package version on the issue.
