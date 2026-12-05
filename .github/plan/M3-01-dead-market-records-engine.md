---
title: "M3-01 · Dead-market records engine (rule, facts, coverage)"
milestone: "M3 · Records & Exports"
labels: ["backend"]
blocked_by: ["M2-GATE"]
estimate: "5h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-14"]
---

## Context

Pillar 3 (dead-market records) answers the "unclaimed losses" pain: a holder must be able to show,
with sources, when a token's market ended. It scores on **Usefulness** and **Coingecko data at work**
(token data, pools including inactive ones, pool OHLCV, token info/holders: four endpoint families
feeding one record). The records are **facts only**: no tax-outcome claim anywhere (PROJECT.md §9,
CLAUDE.md "Domain rules").

## Scope

- `src/core/records/`: a pure module.
  - `isDead(facts, now)`, the dead rule exactly: **no non-anomalous trade for ≥ 30 days, OR total
    reserve across all pools < $100**. "Non-anomalous" excludes trades flagged anomalous by the
    pricing module's existing outlier rule (reuse it; do not write a second one).
  - `buildDeadMarketRecord(mint, facts)` returns `DeadMarketRecord`: `mint`, `last_trade_at`, the last
    trade's size (USD), a daily liquidity series (reserve_in_usd / volume per day from pool OHLCV),
    `reserve_usd_now`, pool status per pool (active / inactive / bonding curve, and graduated or not
    from `launchpad_details`), top-holder share (`holders.distribution_percentage.top_10`), security
    flags (`mint_authority`, `freeze_authority`, `is_honeypot`), and a `record_coverage` list naming
    every fact that CoinGecko did not return (e.g. holders unavailable).
  - Which rule fired (`no_trade_30d` / `reserve_below_100`) is stored on the record.
- `src/adapters/coingecko/`: the calls the record needs, through the M2-02 client (zod-validated,
  shared token bucket, per-scan cap, normalised cache):
  - `onchain/networks/solana/tokens/multi/{addresses}` (batched ≤ 50) for `last_trade_timestamp`
    and `total_reserve_in_usd` (parse the timestamp as string or int)
  - `onchain/networks/solana/tokens/{address}/pools` including inactive and bonding-curve pools
  - pool OHLCV (day) for the liquidity series, cached in `ohlc_cache`
  - token info for holders and security flags
- `src/workflows/`: the scan's `recording` step builds records for every mint the wallet held,
  writes `dead_records` rows idempotently (upsert on `(scan_id, mint)`), and advances the scan to
  `complete` / `partial`. A CoinGecko failure marks that mint's record coverage, never the scan
  as failed.
- Every record fact links its receipt (endpoint path + params, response hash; never the key).
- Fixtures: record, through the adapter, the responses for ≥ 3 real dead tokens (one never-graduated
  pump.fun bonding-curve token, one graduated-then-dead token, one below-$100-reserve token) and one
  live token into `tests/fixtures/coingecko/records/`.

## Out of scope

- The dead-token list UI and print-CSS record page: M3-02.
- Exporting records as CSV/JSON: M3-04.
- Sanitising attacker-controlled token metadata: M4-04 (this ticket stores the mint as identity).

## Acceptance Criteria

- [ ] `isDead` unit tests cover both rule branches, the 30-day boundary (29d 23h → not dead, 30d → dead), the $100 boundary, and an anomalous-only recent trade (→ dead)
- [ ] Fixture replay builds a correct record for each of the ≥ 3 dead tokens and marks the live token not dead (`pnpm vitest run src/core/records tests/records`)
- [ ] Every fact in a record has a receipt; a test asserts no record field lacks a receipt id unless it is listed in `record_coverage`
- [ ] Re-running the `recording` step for the same scan produces identical rows (idempotence test)
- [ ] A CoinGecko 5xx / timeout on one mint marks only that mint's `record_coverage`; the scan ends `complete` or `partial`, never `failed` (fixture test)
- [ ] `grep -riE "tax|loss|deduct|write.?off|negligible" src/core/records` prints nothing (facts-only wording)
- [ ] One live run on a real wallet with a dead token stays within the per-scan CoinGecko cap; calls used are posted on the issue

## Deliverables

- `src/core/records/` (rule, record builder, tests)
- `src/adapters/coingecko/` additions for token multi, token pools, token info
- `src/workflows/` recording step
- `tests/fixtures/coingecko/records/`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/core/records tests/records
pnpm run typecheck && pnpm run lint
! grep -riE "tax|loss|deduct|write.?off|negligible" src/core/records || exit 1
ls tests/fixtures/coingecko/records/ | tee "$TMPDIR/m3-01-fixtures.txt"
[ "$(wc -l < "$TMPDIR/m3-01-fixtures.txt")" -ge 4 ]
```

## Handoff

- **M3-02** renders `dead_records` rows (field names and `record_coverage` as written here).
- **M3-04** includes records in the generic JSON export.
- **M3-GATE** runs the recording step on a real scan.
