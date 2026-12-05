---
title: "M1-03 · Ledger: Helius history reader with checkpoints, pre-flight, history_coverage"
milestone: "M1 · Walking Skeleton"
labels: ["backend", "chain", "critical"]
blocked_by: ["M1-02"]
estimate: "6h"
resources: ["HELIUS"]
needs: ["P-01", "P-02", "P-03", "P-04", "P-06", "P-10", "P-15"]
---

## Context

Solana integration and usefulness both start here. The wallet's own transactions, read through RPC, are the system of record (ADR 0004). CoinGecko's wallet endpoints miss SOL transfers, fees and closes. A ledger that drops or double-counts transactions makes every later price wrong. Users must also be told when history is incomplete: coverage gaps are shown, never hidden.

## Scope

- `src/adapters/helius/`: a client for `getTransactionsForAddress`:
  - Full mode with `filters.tokenAccounts: "balanceChanged"`, `sortOrder: "asc"`, `limit` 1000, resumed with `paginationToken`.
  - Signatures mode for the pre-flight count.
  - zod-validated responses, a timeout on every call, backoff with jitter that honours `Retry-After`.
  - Goes through the shared Postgres token bucket from M1-02 (key `helius`, `HELIUS_RPS_LIMIT`, default 9 RPS).
  - Reads `HELIUS_API_KEY` / `SOLANA_RPC_URL`. The key never appears in logs, errors or stored rows.
- Pre-flight, before any CoinGecko call: count transactions in signatures mode. If the count exceeds `SCAN_MAX_TRANSACTIONS` (default 20,000), read the newest transactions up to the cap and set `history_coverage = truncated` with reason `tx_cap`.
- `history_coverage`:
  - `complete`
  - `pre_2022_gap`: the wallet has activity before slot 111,491,819 (Dec 2022), where `tokenAccounts` is unsupported
  - `truncated(reason)`: for example `tx_cap`, `step_ceiling` or `rpc_error_range`
- The `read` step in `src/workflows/scan.ts` works in coarse chunks:
  - Each chunk is about 240 s of work or less.
  - The cursor (`paginationToken`) is checkpointed on `scans` in the same transaction as that chunk's rows.
  - It respects the per-scan step ceiling.
  - It updates `tx_total`, `tx_read` and `helius_credits`.
  - A failed range is marked on the scan (truncated `rpc_error_range`), and the scan does not fail.
- `src/core/ledger/normalise.ts` (minimal version, pure): one event per transaction with legs from owner-filtered `pre/postTokenBalances` deltas. The deltas use raw `uiTokenAmount.amount` as a bigint, plus the SOL delta from `pre/postBalances`.
  - Minimal kinds: `swap` (one out, one in), `transfer_in`, `transfer_out`, `failed_tx`.
  - M2-01 replaces this with the full rule set behind the same function signature.
- `GET /api/scans/:id/events?cursor=` returns raw events and legs, paginated by `(block_time, signature)`, in the shared error shape. M2-07 extends it with prices.
- Fixtures: replay the M0-03 recordings under `tests/fixtures/helius/`. Live calls are only for proving ACs.

## Out of scope

- Fee, tip and rent legs, wSOL netting, non-signer fills, transfer fees and spam (M2-01).
- Token-2022 scaled amounts (M2-09).
- Older-than-Dec-2022 per-ATA backfill. It is stated as `pre_2022_gap`, never silently hidden. A backfill reader would be a new backlog item, BL-01.

## Acceptance Criteria

- [ ] A fixture-replay test on each of the 5 M0-03 wallets checks three things:
  - The number of distinct signatures stored equals the fixture's transaction count.
  - No duplicate signatures are stored.
  - Each event's legs sum to the transaction's owner balance deltas (bigint equality).
- [ ] Resume test: kill the `read` step after page 1 and rerun it. The final row count equals a clean run, and no page is read twice. The test counts adapter calls.
- [ ] Pre-flight test: with `SCAN_MAX_TRANSACTIONS` set below a fixture wallet's count, the scan stores exactly the cap and records `history_coverage=truncated` with reason `tx_cap`.
- [ ] A fixture wallet with pre-Dec-2022 activity records `pre_2022_gap`. If none of the 5 has it, record one public wallet that does.
- [ ] A 429 fixture with `Retry-After: 2` delays the retry by at least 2 s, and the scan completes.
- [ ] `GET /api/scans/:id/events` pages through all events with a cursor and no gaps or repeats (test).
- [ ] Live proof: a real public wallet scanned locally with `make up` reaches `pricing` with `tx_read == tx_total`. Post the Helius credits used and the step count (≤10) on the issue.
- [ ] Neither the Helius key nor the key-bearing URL appears in logs or DB rows. The test greps the captured logs and a DB dump for the key's env value.
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/adapters/helius/*.ts`, `src/core/ledger/normalise.ts`, `src/core/ledger/coverage.ts`
- `src/workflows/scan.ts`: the `read` step
- `src/app/api/scans/[id]/events/route.ts`
- `tests/unit/ledger/*.test.ts`, `tests/integration/read-step.test.ts`, any new `tests/fixtures/helius/*.json`

## Validation Gate

```bash
set -euo pipefail
make up && pnpm db:migrate
pnpm vitest run tests/unit/ledger tests/integration/read-step.test.ts
pnpm vitest run tests/integration/read-step.test.ts -t "no key in logs" > "$TMPDIR/m1-03-keycheck.log"
./scripts/landing-checks.sh
```

## Handoff

- M1-05 renders `GET /api/scans/:id/events`.
- M2-01 replaces `normalise.ts` with the full rules, keeping its signature and the netting invariant test.
- M2-06 starts the `price` step from the stored events.
- M2-09 adds `ui_multiplier`.
- Post on the issue the measured Helius credits and the workflow events per scan for each fixture wallet. B2's job budget uses these numbers.
