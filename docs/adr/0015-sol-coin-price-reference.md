# ADR 0015: Price SOL before May 2026 from CoinGecko's hourly coin price (extends ADR 0014)

Status: accepted (2026-12-07, owner decision on BL-01 7468402451, M3-10 #108)

Extends [ADR 0014](0014-stablecoin-reference-tier.md). Fixes BL-01 [7468402451](https://github.com/thopatevijay/unpriced/issues/1#issuecomment-7468402451).

## Context
SOL is a reference asset (ADR 0005). A SOL leg priced on its own (network fee, tip, rent, SOL transfer, the SOL side of a swap no swap tier priced) takes the close of the canonical SOL/USDC pool candle that contains its block time (`candle`, pool `58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2`).

That pool serves no hour candle before 2026-04-30T23:00Z. Five recorded requests (`before_timestamp` 2021-12-11, 2024-03-15, 2024-06-24, 2025-08-10) returned 200 with an empty list, and the Orca SOL/USDC pool `Czfq3x…` returned none for 2024-03 either (`tests/fixtures/coingecko/pricing2/ohlcv-canon-*-hour.json`, `ohlcv-orca-2024-03-probe-hour.json`). So every SOL leg before May 2026 ended `needs_review` "no market": 60 of the 94 unpriced legs in the ground-truth eval (commit `3d4ce2a`), 46 in the pre-Dec-2022 wallet's M2-05 chain run. A judge reads an unpriced network fee as a product failure.

ADR 0014 already prices USDC and USDT from CoinGecko's own hourly price for the coin (`/coins/{id}/market_chart/range`, `interval=hourly`), the source and granularity of the FX table.

## Decision
`stable_reference` becomes the **coin reference** tier: CoinGecko's own hourly price of a reference coin, for USDC, USDT and SOL. The stored tier value stays `stable_reference`.

| Mint | CoinGecko coin id |
|---|---|
| `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | `usd-coin` (ADR 0014) |
| `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` | `tether` (ADR 0014) |
| `So11111111111111111111111111111111111111112` (SOL and wSOL, folded by M2-01) | `solana` (the FX table's coin, `FX_COIN_ID`) |

1. **Which SOL legs.** A SOL/wSOL leg, identified by mint only, that no earlier tier priced: no own fill, no implied fill, no same-block trade and no canonical SOL/USDC candle containing its block time. In practice that is every SOL leg before 2026-04-30T23:00Z (`SOL_CANDLE_FLOOR`), and any later SOL leg whose candle ladder comes back empty. It never replaces a tier that prices the leg from the block itself.
2. **Tier placement and name.** USDC and USDT keep their place (after `implied_fill`, before `same_block`, ADR 0014). SOL's coin price is a second entry of the same tier **after `candle`** and before `inactive_source`:
   `own_fill > own_fill_candle_ref > implied_fill > stable_reference (USDC, USDT) > same_block > candle > stable_reference (SOL) > inactive_source > needs_review`.
   - No new `price_tier` value, so no migration and no new badge or filter: the badge reads "CoinGecko coin price" for all three coins, its explanation names them, and the drawer row reads "CoinGecko hourly price of {symbol}" with the point's time.
   - A new tier value was rejected: a migration (`ALTER TYPE … ADD VALUE`), a fourth tier colour and a filter entry, for a leg whose evidence (coin, point, request) is the one ADR 0014 already shows.
3. **`own_fill_candle_ref` does not take the hourly coin price.** Its SOL reference stays the canonical candle (second, then minute) with its published bound (0.46%). Reasons:
   - The bound is measured against CoinGecko's own trade USD for the same transaction, and CoinGecko holds wallet and pool trades only from 2026-05-01. A pre-May swap has no such record, so the eval cannot measure an hourly-point bound where it would apply.
   - The ratio stays exact either way; the error is the reference price, and an hourly point up to 2 h old is a looser reference than a second or minute candle.
   - So a pre-May SOL↔token swap prices its SOL leg here, on its own. Its token leg goes on down the chain; if that ends at the dead-token $0, ADR 0005's owner rule "never $0 a priced swap" (M2-07, `impliedFromPricedSide`) derives it from the priced SOL side as `implied_fill`, whose receipt names `stable_reference` as the tier that priced the first leg.
4. **Rule for the point.** ADR 0014's rule: the last hourly point at or before the block time, at most 2 h older (`STABLE_MAX_AGE_MS`, the FX rule `FX_MAX_AGE_MS`). A later point is never used. With no such point the leg goes on down the chain (and ends `needs_review` "no market").
5. **Source and cost.** `/coins/solana/market_chart/range?vs_currency=usd&interval=hourly`, planned on ADR 0014's fixed 90-day grid (`coinChartRequest`, key `cc:solana:<from>:<to>`, the window starting 2 h early), so a resumed step plans the same keys and all SOL legs of a cell share one request.
   - Before `SOL_CANDLE_FLOOR` the planner asks for the coin chart directly and no longer asks the canonical pool for candles it does not have (each was a paid call returning an empty list). After it, the candle ladder runs first and the coin chart is asked only for a SOL leg it left unpriced.
   - Cost: at most 1 call per 90-day cell that holds such a SOL leg; a scan with SOL legs only after May 2026 makes none.
   - **Sharing with the FX loader, measured:** in the scan path the FX loader is called for `usd`, which needs no rate and makes 0 calls (`ensureFx("usd")`, M2-03). Fiat rates are loaded later, by a background workflow, on windows planned from missing hours (not a grid), and only the ratio is stored. So there is no SOL USD request in a scan to reuse; the coin chart is the scan's only SOL USD request, once per cell.
   - **Receipt:** `source: "coin_price"`, `coinPrice: { coinId: "solana", vsCurrency: "usd", interval: "hourly", pointAt }`, plus the request's receipt (path and params, never the key, and the response hash; never the body). Notes keep the leg's facts ("network fee: not a trade", rent kind).

## Alternatives rejected
- **Another SOL/USDC pool:** the Orca pool had no 2024 candles either, and pool candles before 2026-05-01 are missing for many pools (BL-01 7468402451). Choosing among pools would bring back pool choice for a reference asset.
- **A hard-coded or remembered SOL price:** not sourced, so it breaks the no-fabrication rule.
- **Daily OHLC (`/coins/solana/ohlc`):** one price for a whole day is a far looser reference than an hourly point; the FX table already uses the hourly series.
- **Use the hourly point for `own_fill_candle_ref` too:** rejected for now (point 3): no truth before May 2026 to measure its bound.
- **Leave SOL legs unpriced:** the owner rejected it on 2026-12-07.

## Consequences
- ADR 0005's rule against coin-level prices for long-tail tokens stands. ADR 0014 and this ADR are its only exceptions, and both are reference assets.
- `stable_reference` legs now include SOL. Tier counts and the eval's tier mix show them under `stable_reference`; the eval's coverage table is regenerated (`docs/evidence/accuracy.md`).
- How to reverse: drop SOL from the coin-id map and remove the second chain entry. Stored assignments keep their receipts; a rescan prices those legs as before (no market).
- A later ADR may let `own_fill_candle_ref` use the hourly point once a bound for it can be measured.
