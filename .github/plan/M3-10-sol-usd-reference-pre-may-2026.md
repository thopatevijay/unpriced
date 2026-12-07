---
title: "M3-10 · SOL USD before May 2026 from CoinGecko's hourly coin price (ADR 0015 extends ADR 0014)"
milestone: "M3 · Records & Exports"
labels: ["backend", "critical"]
blocked_by: ["M2-GATE"]
estimate: "4h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-14"]
---

## Context

SOL legs before May 2026 cannot be priced today (BL-01 7468402451, found in M2-05):
- The canonical SOL/USDC pool (Raydium `58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2`, `CANONICAL_SOL_USDC_POOL`) serves no hour candles before 2026-04-30T23:00Z.
  - 5 recorded requests (`before_timestamp` 2021-12-11, 2024-03-15, 2024-06-24, 2025-08-10) all returned 200 with an empty list.
  - The Orca SOL/USDC pool `Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE` returned none for 2024-03 either.
  - Fixtures: `tests/fixtures/coingecko/pricing2/ohlcv-canon-*-hour.json`, `ohlcv-orca-2024-03-probe-hour.json`.
- So SOL fee, tip, rent and transfer legs before May 2026, and the SOL reference of `own_fill_candle_ref`, end `needs_review` `no_market`.
  - In the M2-05 chain run the pre-Dec-2022 wallet had 46 such legs.
  - The ground-truth eval (`docs/evidence/accuracy.md`) lists 76 `no_market` legs, among them `swap / fee / SOL` 15 and `failed_tx / fee / SOL` 11.
- A judge reads a fee with no price as a product failure.

ADR 0014 already prices USDC and USDT from CoinGecko's own hourly coin price (`/coins/{id}/market_chart/range`, `interval=hourly`), the same source and granularity as the FX table. The FX loader already requests `/coins/solana/market_chart/range` in USD for every scan (`FX_SOURCE_PATH`), so SOL's hourly USD price is fetched today and thrown away after the FX ratio.

**Owner decision 2026-12-07:** price SOL before May 2026 from CoinGecko's hourly coin price, decided in a **new ADR that extends ADR 0014**, written before the code. Scores on **CoinGecko data at work** and **Execution** (coverage measured by the eval).

## Scope

1. **ADR first:** `docs/adr/0015-sol-coin-price-reference.md` (status accepted with the owner's 2026-12-07 decision, linking BL-01 7468402451 and ADR 0014). Merged in this PR before any code that depends on it. It decides and records:
   - **Which SOL legs:** SOL/wSOL (`SOL_MINT`, by mint only) legs whose block time has no canonical SOL/USDC candle. The proposed rule: before 2026-04-30T23:00Z, or any time the candle tier finds no candle containing the block time. It never replaces a tier that prices the leg exactly (own_fill, implied_fill, same_block).
   - **Tier placement and name:** either widen `stable_reference` to a "coin reference" set (USDC, USDT, SOL) or add a new tier; the `price_tier` enum, badge and drawer consequences either way.
   - **`own_fill_candle_ref`:** may an hourly SOL coin price be the SOL reference of an own fill? If yes, the receipt must show the coin-price source, and the eval measures that case against its own bound, separately from the published candle bound (0.46%). If no, those swaps stay as they are.
   - **Rule for the point:** the last hourly point at or before the block time, at most 2 h older (ADR 0014 / FX rule). A later point is never used.
   - **Source and cost:** `/coins/solana/market_chart/range?vs_currency=usd&interval=hourly`, reusing the FX loader's SOL USD requests and cache where they cover the hours (one request grid, so a resumed step plans the same keys). Receipt `source: "coin_price"`, `coinPrice: { coinId: "solana", vsCurrency: "usd", pointAt, interval }`; never the key, never the body.
   - Alternatives rejected (e.g. another SOL pool, a hard-coded price, daily OHLC) and how to reverse it.
2. `src/core/pricing/` (hot files: small diffs, coordinate):
   - generalise `stable-reference.ts`' coin-id map and point rule to SOL as the ADR decides
   - `plan-requests.ts` plans SOL's coin chart only for the hours that need it
   - `tiers.ts` order per the ADR
   - `src/core` stays free of SDK and I/O.
3. `src/adapters/coingecko/`: the coin-chart request for `solana` shares the FX loader's request/cache key for the same window, so a scan does not ask twice. Migration only if the ADR adds a tier value.
4. Receipt drawer and tier badge: the new or widened variant shows "CoinGecko hourly price of SOL" with the point's time (`docs/design/screens/receipt-drawer.md` updated if the copy changes; copy in `en.json`).
5. Fixtures: record the SOL hourly coin charts the eval and the pre-Dec-2022 chain need into `tests/fixtures/coingecko/` and `tests/fixtures/ground-truth/coingecko/` (manifest updated, `validate-manifest.ts` passes).
6. Re-run `pnpm eval:accuracy` and regenerate `docs/evidence/accuracy.md`.

### CoinGecko budget

- Product cost: usually 0 extra calls per scan (the FX loader already fetches SOL USD for the scan's span). At most 1 call per uncovered 90-day cell.
- Recording budget for this ticket: **≤ 40 live calls**. That covers SOL hourly charts for the ground-truth set's pre-May-2026 span (2021–2026 in ≤ 90-day cells; only cells that hold a needs_review SOL leg are recorded), plus one live proof scan of the pre-Dec-2022 wallet.
- Calls used are posted on the issue (`SPEND_TAG=M3-10`).

## Out of scope

- Coin-level prices for long-tail tokens: ADR 0005's rule stands (ADR 0014 and this ADR are the only exceptions: reference assets).
- SOL legs after May 2026: they keep the canonical-pool candle.
- Lowering any eval threshold: never. If a threshold breaks, fix or ask the owner.

## Acceptance Criteria

- [ ] `docs/adr/0015-sol-coin-price-reference.md` exists, is accepted, links ADR 0014 and BL-01 7468402451, and answers every question in Scope step 1; its commit precedes the pricing code in the PR
- [ ] Unit tests: a pre-May-2026 SOL fee leg is priced from the hourly point at or before its block time (≤ 2 h); a point after the block time or > 2 h older is never used; an exactly-priced tier still wins; a post-May-2026 SOL leg keeps its candle (`pnpm vitest run src/core/pricing`)
- [ ] Every new assignment has a receipt with `source: "coin_price"`, `coinId: "solana"`; no receipt contains the key or a response body (existing receipt tests extended)
- [ ] `pnpm eval:accuracy` passes every threshold, none changed (ratio exactness 100%, own_fill reference USD 100%, candle-ref ≥ 95% within its bound, coverage ≥ 90%); `no_market` SOL legs drop, before/after counts posted on the issue and in `docs/evidence/accuracy.md`
- [ ] `git diff origin/main -- tests/eval/accuracy.ts | grep -E '^[-+].*THRESHOLDS'` prints nothing (no threshold edited)
- [ ] A live scan of the pre-Dec-2022 wallet shows its formerly `no_market` SOL legs priced with receipts; calls used ≤ 40, posted on the issue
- [ ] The receipt drawer shows the SOL coin-price source (component test)

## Deliverables

- `docs/adr/0015-sol-coin-price-reference.md`
- `src/core/pricing/` changes + tests; `src/adapters/coingecko/` request sharing; migration if the ADR adds a tier
- Recorded SOL coin charts and manifest update
- Regenerated `docs/evidence/accuracy.md`

## Validation Gate

```bash
set -euo pipefail
test -f docs/adr/0015-sol-coin-price-reference.md
grep -q "0014" docs/adr/0015-sol-coin-price-reference.md
pnpm vitest run src/core/pricing tests/unit/pricing
pnpm run typecheck && pnpm run lint
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm eval:accuracy
pnpm tsx tests/eval/validate-manifest.ts
# thresholds are never lowered
! git diff origin/main -- tests/eval/accuracy.ts | grep -E '^[-+].*THRESHOLDS' || exit 1
```

## Handoff

- **M3-GATE** scans a ground-truth wallet with pre-May-2026 history; its numbers table shows the new tier mix.
- **M4-06** e2e replay: any new SOL coin-chart recordings must be in the replay set.
- **M5-02** README: the accuracy numbers come from the regenerated `docs/evidence/accuracy.md` only.
- Update BL-01 7468402451 to fixed with this PR.
