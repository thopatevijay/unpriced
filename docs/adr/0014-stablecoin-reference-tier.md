# ADR 0014: Price USDC and USDT from CoinGecko's own coin price (`stable_reference` tier)

Status: accepted (2026-12-07, owner decision on #24, M2-07)

## Context
USDC and USDT are reference assets (ADR 0005): in a swap they price the other side. A USDC or USDT leg that no swap tier prices (a transfer, a platform fee, a swap leg whose trade CoinGecko does not list) went down the long-tail chain instead: token pools, pool trades, pool candles. That chain cannot price a stablecoin:
- CoinGecko's pool list for the USDC mint is led by pools with spoofed reserves (recorded 2026-12-07, `tests/fixtures/ground-truth/coingecko/token-pools-EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v.json`: "MONERO / USDC" with `reserve_in_usd` 5.9 billion, "GRAM / USDC" 9.8 billion). Pool choice by reserve would pick one of them.
- In almost every pool USDC is the quote token, so its candles price the other token.

The result was `needs_review` "no market" on USDC (84 of the 174 unpriced legs in the ground-truth eval; every Needs review example on the pump.fun trader's scan). A judge reads that as a product failure. A hard-coded $1 would be a fabricated number.

## Decision
Add a tier `stable_reference` between `implied_fill` and `same_block`. It prices a leg only when its mint is USDC or USDT, identified by mint:

| Mint | CoinGecko coin id (verified 2026-12-07 with `/coins/solana/contract/{mint}`) |
|---|---|
| `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | `usd-coin` |
| `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` | `tether` |

- **Source:** `/coins/{id}/market_chart/range?vs_currency=usd&interval=hourly`, the same CoinGecko endpoint and granularity as the FX table (ADR 0005, "FX: hourly, CoinGecko"). Requests sit on a fixed 90-day grid, so a resumed step plans the same keys. Each request has a receipt: path and params, never the key, plus the response hash.
- **Rule:** the price is the last hourly point at or before the block time, when it is at most 2 hours older (the FX rule). With no such point the leg goes on down the chain. A point after the block time is never used.
- **Receipt:** `source: "coin_price"` and `coinPrice: { coinId, vsCurrency, pointAt, interval }`. The drawer shows the coin, the point's time and the request.
- **Planning:** the price step never fetches pools, pool trades, pool candles or token prices for USDC and USDT. It asks only for their coin chart, after wallet trades.

## Alternatives rejected
- **Hard-coded $1:** not sourced, so it breaks the no-fabrication rule.
- **The canonical SOL/USDC pool's candle inverted (`token=quote`):** this needs a new OHLCV parameter and a cache-key change (`ohlc_cache` has no token column), and USDT needs a second canonical pool. It prices the stablecoin through one pool's own USD path rather than CoinGecko's price for the coin.
- **Keep the long-tail chain:** it picks spoofed pools or prices nothing.

## Consequences
- ADR 0005 rejected coin-level prices for long-tail tokens. This ADR keeps that rule and makes one exception: the two reference stablecoins, priced the way the FX table prices the fiat conversion.
- The `price_tier` enum gains a value (migration 0005). The tier badge, filter and drawer get a new variant.
- A scan with USDC or USDT legs costs about 1 call per 90 days of such legs, instead of pool and trade calls on spoofed pools.
- The cost to reverse is low: remove the tier and the request kind; stored assignments keep their receipts.
