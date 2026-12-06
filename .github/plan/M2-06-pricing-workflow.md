---
title: "M2-06 · Pricing workflow steps + pricing_coverage + ledger-driven CG windows"
milestone: "M2 · Core Loop"
labels: ["backend", "critical"]
blocked_by: ["M2-05", "M2-03"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-06", "P-10", "P-14", "P-15"]
---

## Context

The pricing engine is pure. This ticket wires it into the durable scan. It requests CoinGecko data only for windows that contain ledger events (ADR 0006, B6 #11), stays inside the step and call budgets, and reports `pricing_coverage` honestly (B6 #15). The p95 scan target is ≤ 3 min for wallets with ≤ 2k transactions. Judges' scans run on a shared 500k-call key.

## Scope

- The `price` step(s) in `src/workflows/scan.ts`:
  - **Plan windows** (`src/core/pricing/plan-requests.ts`, pure):
    - Wallet trades are requested only for 30-day windows that contain swaps, with a token filter, and matched by signature.
    - `same_block` requests are ±1 min per pool, batched by pool and merged when windows overlap.
    - Candles are requested per (pool, timeframe), using `before_timestamp` paging.
    - Requests already in the cache are dropped first.
  - **Fetch** through the M2-02 adapter. Every call goes through the shared bucket.
  - **Assign:** run the M2-04 and M2-05 tier chain per leg.
  - **Persist:** in one transaction per chunk, write the assignments and receipts, upserted on `leg_id`. The same transaction writes the counters (`legs_priced`, `cg_calls`) and the cursor checkpoint.
  - Spam events are excluded, and `spam_excluded` is counted.
- `ensureFx("usd", minHour, maxHour)` from M2-03 runs before the scan completes.
- Error handling:
  - `BudgetExceeded`: the remaining legs get needs_review "budget". The scan still completes.
  - `CircuitOpen`: the scan goes to `waiting_for_data`, then resumes at the checkpoint with backoff.
  - A step failure after retries marks its leg range as needs_review "history_gap" or "budget". The scan does not fail.
- `scans.pricing_coverage` is written: needs_review counts by reason, priced leg counts by tier, and the coverage fact "CoinGecko has no record before X" when a window returns none.
- The total step count, including `read`, stays ≤ 10 per scan. Coarse chunks of about 240 s are used.
- Per-scan metrics (calls, duration, tier mix) are logged with `scanId`.
- The `record` step still only transitions state until M3-01.

## Out of scope

- The dead-market records step (M3-01).
- The 24 h wallet cache, credit alerts and demo-wallet cache (M4-05).
- The load test (M4-07).

## Acceptance Criteria

- [ ] `plan-requests` unit tests check four things:
  - A wallet with swaps in 3 months requests exactly the windows containing swaps, never an empty 30-day window.
  - Overlapping ±1 min windows on one pool merge into one request.
  - Cached candles produce 0 requests.
  - A wallet with no swaps requests no wallet trades.
- [ ] End-to-end fixture replay (docker Postgres, local Workflow world, recorded Helius and CoinGecko, no keys): the M1 production wallet's fixtures reach `complete` with these results:
  - exactly one assignment per non-spam leg
  - `pricing_coverage` written
  - `step_count ≤ 10`
- [ ] Resume test: kill the `price` step mid-way and rerun it. The assignment count equals a clean run, and no CoinGecko request is repeated. The test counts adapter calls.
- [ ] Budget test: with `SCAN_MAX_CG_CALLS` lowered, the scan completes, and its remaining legs carry needs_review "budget".
- [ ] Breaker test: injected 503s park the scan in `waiting_for_data`. It completes after the breaker closes.
- [ ] Live proof: scan one real public wallet with ≤ 2k transactions using `make up` and live keys. Post on the issue:
  - wall time (target ≤ 3 min)
  - CoinGecko calls
  - Helius credits
  - workflow events
  - the tier mix
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/pricing/plan-requests.ts`, `src/core/pricing/coverage.ts`, the `price` step in `src/workflows/scan.ts`
- `tests/unit/pricing/plan-requests.test.ts`, `tests/integration/price-step.test.ts`

## Validation Gate

```bash
set -euo pipefail
make db-up && pnpm db:migrate   # db-up: `make up` runs next dev in the foreground (BL-01)
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:$((5432 + ${PORT_OFFSET:-0}))/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm vitest run tests/unit/pricing/plan-requests.test.ts tests/integration/price-step.test.ts
./scripts/landing-checks.sh
```

## Handoff

- M2-07 reads the assignments, receipts and `pricing_coverage` through the events API.
- M3-01 fills the `record` step.
- M4-05 and M4-07 build on the measured calls per scan. Post the live-proof numbers, which update B2's "~150 calls per median scan" estimate.
