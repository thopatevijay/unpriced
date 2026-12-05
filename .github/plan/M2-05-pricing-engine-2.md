---
title: "M2-05 · Pricing engine II: same_block, candle (pool choice incl. inactive/bonding), inactive_source rules, needs_review reasons"
milestone: "M2 · Core Loop"
labels: ["backend", "critical"]
blocked_by: ["M2-04"]
estimate: "6h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-14"]
---

## Context

A large share of the events tax tools fail on are not priceable swaps:
- airdrops
- transfers
- fees
- tokens that only traded on a bonding curve
- tokens that died

The pain research says 68.67% of pump.fun tokens die on launch day. These events need pool-level CoinGecko data (trades, OHLCV, inactive and bonding-curve pools), with honest labels where the market had already ended (B6 #16). This tier set decides the ≥90% unpriced-coverage metric.

## Scope

All work is in `src/core/pricing/`, pure, and plugs into M2-04's tier chain.

- **`same_block`:** prices from trades in the same pool and the same slot. If there are none, it uses the nearest trades within ±60 s.
  - The price is the volume-weighted mean of those trades' USD prices.
  - The receipt lists the trade ids, the pool and the window.
- **`candle`:** pool OHLCV at the event time.
  - Timeframe preference: `second` (aggregate 1), then `minute` (1), then `hour` (1).
  - Value: the close of the candle containing the time. The receipt records o/h/l/c, the timeframe, and why that timeframe was used.
  - **Pool choice** (`pool-choice.ts`), from `tokenPools(mint, {includeInactive:true})`:
    - Keep pools that existed at the event time (`pool_created_at` ≤ t). This includes inactive and bonding-curve pools (pump-fun, launchpad).
    - Prefer the bonding-curve pool before `launchpad_details.completed_at`, and the migrated pool after it.
    - Otherwise take the pool with the highest reserve that has a candle within the timeframe tolerance.
    - The choice and the rejected pools are recorded in the receipt.
- **`inactive_source`:** only for events after the token's `last_trade_timestamp`.
  - Labelled "last market price, N days before".
  - **Disposals after market death:** if the token meets the dead rule at the event time, the event gets a recommended value of $0 with the label "no market". The rule: ≥30 days with no non-anomalous trade, or total reserve below $100 across all pools. The stale price is kept in the receipt as evidence.
  - The rule lives in `src/core/records/dead-rule.ts` as a pure function, so M3-01 reuses it.
- **`needs_review` reasons** (an exhaustive union):
  - `multi_asset` (from M2-04)
  - `scaled_token` (until M2-09 confirms)
  - `budget`
  - `no_market`: no pool and no candle
  - `history_gap`: the event falls in a range marked by the ledger
  - `spam_excluded`: kept but not priced; counted separately
  - `fx_gap` is not a reason; it is applied at read time (M2-03)
- **Edge legs (B6 #23)**, priced here. Each has a fixture test:
  1. A failed tx's fee leg is priced as SOL by `candle` on the canonical SOL/USDC pool.
  2. Fee and tip legs on successful txs are priced as SOL the same way.
  3. `rent_deposit` and `rent_refund` legs are priced as SOL by candle, kind preserved. The receipt states they are not trades.
  4. A non-signer fill has no fee leg, so no fee assignment exists.
  5. A Token-2022 transfer-fee receive is priced on the received amount, and the note is carried to the receipt.
  6. Folded wSOL open/close produces no priced leg, because net zero is skipped.
  7. An `airdrop_like` receive is priced by `same_block` or `candle` at receipt time.
- Fixtures:
  - recorded `trades/range`, `tokens/{mint}/pools?include_inactive_source=true`, OHLCV second/minute/hour, `simple/token_price` (with `last_trade_timestamp`) and `pool` responses
  - at least one bonding-curve token and one dead token
  - Missing ones are recorded live with the M0-04 recorder; post the call count.

## Out of scope

- Window selection and batching of requests (M2-06).
- Dead-market records for the dead-token screen (M3-01). This ticket only shares the pure dead rule.
- Scaled-token resolution (M2-09).

## Acceptance Criteria

- [ ] A `same_block` fixture test on a real airdrop or transfer prices it from recorded pool trades in the same slot. The fallback test with ±60 s uses a slot that has no trades.
- [ ] `candle` fixture tests cover:
  - second-candle success
  - fallback to minute when second has no data
  - fallback to hour
  - each records the timeframe in the receipt
- [ ] A pool-choice test on a real pump.fun token picks the bonding-curve pool before graduation and the migrated pool after, both from recorded `tokenPools` and `pool` data.
- [ ] `inactive_source` tests:
  - An event before `last_trade_timestamp` never gets it.
  - An event 12 days after gets "last market price, 12 days before".
  - A disposal after the dead rule holds gets $0 "no market", with the stale price in the receipt.
- [ ] The dead rule's unit tests cover the 30-day boundary (29 d 23 h → not dead; 30 d → dead), the $100 reserve boundary, and anomalous trades being ignored.
- [ ] All 7 edge-leg cases above have a passing fixture test.
- [ ] The `needs_review` reason union is exhaustive. A `never` switch fails typecheck if a reason is added without handling.
- [ ] Full chain: running M2-04 + M2-05 over all legs of the 5 M0-03 wallets gives exactly one assignment per leg, and every non-needs_review assignment has a receipt. Post the per-tier counts on the issue.
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/pricing/{same-block.ts,candle.ts,pool-choice.ts,inactive-source.ts,reasons.ts}`, `src/core/records/dead-rule.ts`
- `tests/unit/pricing/{same-block,candle,pool-choice,inactive-source,edge-legs-2,chain}.test.ts`, `tests/fixtures/coingecko/*.json`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run tests/unit/pricing tests/unit/records
pnpm typecheck
./scripts/landing-checks.sh
```

## Handoff

- M2-06 supplies `same_block` windows (±1 min per pool, batched), pool lists and candles, and persists the assignments.
- M3-01 imports `dead-rule.ts`.
- M2-07 renders tier labels, including "last market price, N days before" and "no market".
- M2-08 reports the tier mix.
