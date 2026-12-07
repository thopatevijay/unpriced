---
title: "M2-04 · Pricing engine I: own_fill, own_fill_candle_ref, implied_fill (pure)"
milestone: "M2 · Core Loop"
labels: ["backend", "critical"]
blocked_by: ["M2-01", "M2-02"]
estimate: "6h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-37"]
---

## Context

This is the product's central claim: the price of a swap is the user's own fill. It comes from the exact ratio of on-chain amounts, multiplied by a sourced USD reference. It is not an aggregator's coin price, which is why tax tools fail on these tokens. Usefulness, "Coingecko data at work" and "no fabricated results" all depend on it (ADR 0005, B6 #3, #4). The demo's receipt ("1.2M tokens for 0.48 SOL → SOL at that second → value, tier own fill, the matching CoinGecko trade") is produced here.

## Scope

All of this lives in `src/core/pricing/`, pure, with exact rational arithmetic on bigint. No float is used until display.

- **Reference assets:**
  - SOL, with wSOL already folded by M2-01
  - USDC and USDT by mint
  - The list is in `reference-assets.ts`.
- **`own_fill`:**
  - **Condition:** the swap has exactly one non-reference `trade` leg and one reference `trade` leg, and no `multi_asset` flag.
  - **Unit price:** `reference_amount(trade role only) / token_amount × reference_usd`.
  - **Reference USD:** the matched CoinGecko wallet trade's `price_*_in_usd` for the reference token. The match is by signature in `trade_price_cache`, or from `walletTrades` results passed in.
  - **Receipt:** the trade id, pool, dex, block, and endpoint + params.
- **`own_fill_candle_ref`:** the same ratio, but the reference USD comes from the canonical SOL/USDC pool OHLCV candle containing the block time.
  - It tries second candles first, then minute.
  - The pool address is from M0-04 and recorded in `.dev-refs.md`; in code it is a constant with a comment.
  - The receipt holds the candle and the published bound.
- **`implied_fill`:** a token→token swap.
  - Price the more liquid leg. Liquidity is decided by `reserve_in_usd` among the inputs passed in.
  - Do it via own-fill reference data if that leg has a match, otherwise via the candle input supplied by the caller.
  - Derive the other leg from the exact ratio.
  - The receipt links both.
- **Inputs:**
  - The engine takes `(event, legs, evidence)`, where evidence is a plain object of matched trades and candles.
  - It returns one `PriceAssignment` per leg, or defers to M2-05's tiers through `assignPrice`'s ordered tier chain.
  - The chain is defined here as `own_fill > own_fill_candle_ref > implied_fill > (M2-05 tiers) > needs_review`.
- **Edge legs (B6 #23).** For each, a fixture test pins what it does to the swap price:
  1. **Fee leg** (fee payer): excluded from the swap ratio. The swap's unit price is identical with and without the fee.
  2. **Jito tip and platform-fee legs:** excluded from the ratio.
  3. **Failed tx:** it has no trade legs, so the engine assigns no swap tier and only the fee leg reaches M2-05.
  4. **Non-signer fill:** there is no fee leg. The ratio uses the trade legs only, and the price equals the CoinGecko trade's implied price.
  5. **Token-2022 transfer fee on the received token:** the token amount in the ratio is the amount actually received. The receipt carries the "transfer fee withheld: N" note.
  6. **wSOL ATA open/close inside the swap:** the folded rent never enters the reference amount.
  7. **`rent_deposit` / `rent_refund` in a swap tx:** excluded from the ratio.
  8. **More than 2 net mints:** `needs_review` with reason `multi_asset`.
- **Published bound:** `src/core/pricing/bounds.ts` holds the tolerance between the `own_fill_candle_ref` reference and a CoinGecko trade price. It starts as a placeholder and is set from M2-08's measured distribution. The value is cited in docs/evidence/accuracy.md and shown in receipts.

## Out of scope

- `same_block`, `candle`, `inactive_source` and the needs_review reasons other than `multi_asset` (M2-05).
- Fetching the evidence (M2-06).
- The ground-truth set and the CI eval (M2-08).
- Scaled Token-2022 amounts (M2-09).

## Acceptance Criteria

- [ ] An `own_fill` fixture test on a real swap with a matched CoinGecko trade gives a unit price equal to the CoinGecko trade's `price_to_in_usd` (or `from`) to 6 significant figures. The ratio equals the on-chain raw amounts exactly as a rational.
- [ ] An `own_fill_candle_ref` fixture test (same swap, trade match removed) uses the recorded SOL/USDC candle and records the candle ts in the receipt.
- [ ] An `implied_fill` fixture test on a real token→token swap prices the liquid leg, and the derived leg × amount equals the liquid leg's value exactly.
- [ ] All 8 edge-leg cases above have a passing fixture test, each using M2-01's case fixtures.
- [ ] Every non-needs_review assignment has a receipt, and every needs_review assignment has a reason. A property test over all swap fixtures checks this.
- [ ] Determinism: the same inputs give byte-identical outputs over 100 runs. No `Date.now`, randomness or I/O is used; the ESLint boundary enforces this.
- [ ] No float arithmetic in `src/core/pricing` on amounts or prices (grep and lint rule).
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/pricing/{engine.ts,own-fill.ts,implied-fill.ts,reference-assets.ts,rational.ts,bounds.ts,tiers.ts}`
- `tests/unit/pricing/{own-fill,implied-fill,edge-legs}.test.ts`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run tests/unit/pricing
! grep -nE "parseFloat|Math\.(round|floor)\(.*price" src/core/pricing/*.ts || exit 1
./scripts/landing-checks.sh
```

## Handoff

- M2-05 adds its tiers to `tiers.ts` and the chain in `engine.ts`.
- M2-06 builds the `evidence` object from the adapter and persists the assignments and receipts.
- M2-08 runs the engine over the ground-truth set and sets `bounds.ts` from measurements.
- M2-07 shows the receipt fields named here.
