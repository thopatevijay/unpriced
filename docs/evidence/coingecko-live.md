# CoinGecko live evidence (M0-04)

Measured on **2026-12-05** with the Analyst key, through `@coingecko/coingecko-typescript` 9.1.0 (`environment: 'pro'`, base `https://pro-api.coingecko.com/api/v3`). Requests are listed as path + params; the key is never recorded. Every fixture named below is in `tests/fixtures/coingecko/<folder>/`, with a `manifest.json` per folder, and is asserted by `tests/fixtures/coingecko/findings.test.ts`. Recorder: `node --env-file=.env scripts/spikes/record-coingecko.ts <step>`.

These answer the seven open items in the kickoff API notes (§10).

Addresses used (real public mainnet accounts, all found through CoinGecko itself):

| Role | Address |
|---|---|
| Long-lived wallet (WIF holder since Dec 2023) | `F71rqn4UuBMVWhdE1Yr1aNmkXieTBVitFWyYgNDditV` |
| Active memecoin trader | `4PHFronnWowjfFWZDWdRqSFmsHfUQL6K7sD5t8M1D2mJ` |
| Calls-per-scan wallets | `2CgZUDJAX9ZCq1oYE186H9g5rAczjBL8KyT6fsXQVKi2`, `2DZUS7p9ruQTWrCyxwrDkq5FDKyFfLAAuL8CANTPqYfz` |
| SOL/USDC Raydium AMM pool | `58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2` (and Orca `Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE`) |
| WIF/SOL Raydium pool | `EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx` |
| Dead token THAD (last trade 2024-04-22, reserve $0.23) | mint `H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1`, pool `HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK` |
| Pre-graduation pump-fun pools | `4iJBde3Yi7QW8moNYwDGnkq9hAdDHK4E8GVysBE5kvJq` (created 2025-10-31, never graduated), `HZFyM5fyt4qUNkUqVpqcEDXT8PzppXDYwPdBNqdTUSkc` (live) |

## 1. Wallet trades/transfers depth, and PnL span

**Answer: no floor found back to December 2023. `pnl` covers all time.**

- `GET /onchain/networks/solana/wallets/F71rqn…/trades?from=2023-12-22&to=2024-01-20&per_page=300` (2026-12-05) returned 24 rows dated 2023-12-23. Fixture: `wallet-trades/old-wallet-2023-12-22.json`.
- Walking the same wallet back in 30-day windows from 2026-12-05 to 2023-06-01 (`depth` step, 86 calls) found transfers in every month back to 2023-12-08 and nothing before. The wallet's first activity is December 2023, so the API holds at least about 3 years of history. A wallet active before Dec 2023 was not tested. Fixture: `wallet-transfers/old-wallet-2023-12-22.json`.
- Windows longer than 30 days return `400` `"Invalid range: window cannot exceed 30 days."` (fixture `errors/400-wallet-window-over-30-days.json`). An empty window returns `200` with `data: []`.
- `GET /onchain/wallets/F71rqn…/pnl?networks=solana&per_page=300` (2026-12-05): WIF `total_buy_count = 23`. That equals the 22 WIF-buying rows in the Dec 2023 window plus 1 in Feb 2024. PnL therefore spans the wallet's whole history, and it counts trade **rows** (hops), not transactions. Fixture: `wallet-pnl/old-wallet.json`.
- Cursors: `meta.next_cursor` is opaque base64 JSON that includes a request fingerprint. Fixtures store `REDACTED_OPAQUE_CURSOR`.

## 2. Wallet trades coverage

**Answer: bonding-curve fills are included; a multi-hop route gives one row per pool hop; non-signer fills were not observed (unknown, BL-01).**

- Multi-hop: tx `3Ek9SCJRwW…` (2023-12-23, slot 237480582) has **3 rows** in the window above: USDC→SOL (Orca), SOL→WIF (Orca) and USDC→WIF (Orca). Each row has its own `pool_address`, and all share `tx_hash` and `block_number`. The wallet's own fill is the sum over the hops for the legs it touches.
- Bonding curves: `GET /onchain/networks/solana/wallets/4PHFron…/trades?per_page=300` (2026-12-05, no window, so the last 7 days) included `pump-fun` and `meteora-dbc` rows, plus `pumpswap`, `raydium-clmm`, `meteora-damm-v2`, `orca` and others. Fixture: `wallet-trades/pump-trader-recent.json`.
- Signer: in 900 rows from 3 active wallets, and in every recorded fixture row, `tx_from_address` equalled the queried wallet. No keeper-filled (limit-order or DCA) row was found, so whether non-signer fills are indexed is **unknown**. It is logged to BL-01, and M2-08's ground-truth set should include such a fill.
- Signature match (AC 3): Helius `getTransaction` on `3Ek9SCJRwW…`, `3NeYBqjVMq…` (pump-fun) and `2E9pX5SbgN…` (meteora-dbc) returned slots 237480582, 477745028 and 476795617, each **equal to the row's `block_number`**. Each fee payer equals `tx_from_address`. Fixture: `cross-ref/helius-slots.json`.

## 3. Earliest `from` on pool trades/range

**Answer: data starts at 2026-05-01T00:00Z. 2024 trades cannot be fetched.** Earlier windows return `200` with `data: []` and no error.

- `GET /onchain/networks/solana/pools/58oQCh…/trades/range?from=1777593600&to=1777594200&per_page=300` (2026-05-01 00:00–00:10 UTC, run 2026-12-05): 94 rows, the oldest at `2026-05-01T00:00:00Z`. Fixture: `pool-trades-range/floor-2026-05-01.json`.
- `from=1777507200&to=1777593599` (all of 2026-04-30): 0 rows. `from=1709251200&to=1709251800` (2024-03-01): 0 rows. Fixtures: `before-floor-2026-04-30.json`, `year-2024-03-01.json`.
- The Orca SOL/USDC pool has the same floor (0 rows on 2026-04-30, 227 rows in 2026-05-01 00:00–00:10). The floor is global, not per pool. A re-check in M2 will show whether it is a fixed start or a rolling ~218-day window.
- Impact: the `same_block` tier (pool trades within ±1 min) is unavailable for events before 2026-05-01 (BL-01). Wallet trades (item 1) are **not** subject to this floor.
- `from` later than `to` returns `400` `"Invalid range: from must be earlier than to."` (`errors/400-range-from-after-to.json`).

## 4. Pool OHLCV on dead and bonding-curve pools; `second` horizon

**Answer: dead pools, pre-graduation pump-fun pools and old dates all serve candles, `second` included.**

| Request (2026-12-05), `aggregate=1&limit=1000` | Result | Fixture (`pool-ohlcv/`) |
|---|---|---|
| dead pool `HGQfgR…/ohlcv/day?before_timestamp=1796000000` | 17 daily candles, 2024-03-14 … 2024-04-22 | `dead-pool-day.json` |
| dead pool `…/ohlcv/second?before_timestamp=1713765600` | candle at 2024-04-22T05:52:30Z | `dead-pool-second.json` |
| pump-fun bonding curve `4iJBde…/ohlcv/second?before_timestamp=1762000000` | candle at 2025-10-31T16:22:58Z | `bonding-curve-old-second.json` |
| same pool `/ohlcv/day` | 5 candles 2025-10-31 … 2026-10-06 | `bonding-curve-old-day.json` |
| live bonding curve `HZFyM5…/ohlcv/second` | 1,000 candles | `bonding-curve-live-second.json` |
| WIF pool `EP2ib6…/ohlcv/second?before_timestamp=1703301000` | 1,000 candles, 2023-12-23 02:40:05 … 03:09:59 | `wif-2023-12-23-second.json` |
| same pool `/ohlcv/minute` (fallback) | 1,000 candles to 2023-12-23 03:09 | `wif-2023-12-23-minute.json` |

`second` candles exist only for seconds that had trades: empty intervals are omitted unless `include_empty_intervals=true`. One call covers at most 1,000 traded seconds.

## 5. `include_inactive_source` horizon

**Answer: "regardless of age". The 1-year limit in the onchain-simple-price docs is wrong for Solana.**

- `GET /onchain/simple/networks/solana/token_price/H8Cp2v…?include_inactive_source=true&include_total_reserve_in_usd=true` (2026-12-05): price `0.0000000133110085794228`, `last_trade_timestamp` `"1713765150"` (2024-04-22, about 2.6 years ago). Without the flag: price `null` and no `last_trade_timestamp` key. Fixtures: `inactive-source/simple-price-inactive.json`, `simple-price-default.json`.
- A 100-mint batch on the same day priced a token last traded 2024-03-10 the same way, and 64 of the 96 mints were priced only with the flag.
- `GET /onchain/networks/solana/tokens/H8Cp2v…/ohlcv/day`: `404` without the flag. With `include_inactive_source=true` it returns 17 daily candles from the dead pool. Fixtures: `token-ohlcv-day-default.json`, `token-ohlcv-day-inactive.json`.
- `GET /onchain/networks/solana/tokens/H8Cp2v…`: `price_usd` and `last_trade_timestamp` are both `null` without the flag; with it they are populated (`token-default.json`, `token-inactive.json`).

## 6. Credit cost per call, and the error envelope

**Answer: 1 credit per uncached call on every endpoint tested. A repeat inside the endpoint's cache TTL costs 0, and 4xx responses cost 0. `/key` costs 1.**

Method: read `GET /key`, make 5 identical calls, wait 8 s, read `/key` again. The delta minus the first `/key` read gives the cost (`credits` step, 2026-12-05; fixture `key/credits.json`).

| Class | Credits for 5 identical calls |
|---|---|
| `/key` | 5 |
| wallet trades (30-day window) | 5 |
| wallet transfers | 5 |
| onchain simple token_price | 5 |
| wallet pnl (cache 60 s) | 1 |
| pool trades/range (cache 60 s) | 1 |
| pool OHLCV second (cache 10 s) | 1 |
| market_chart/range (cache 5 min) | 1 |
| `400` window > 30 days | 0 |

Session total: the `/key` counter rose from 16 to 443 (**427 credits**) for 463 logged calls. The gap is cache hits and 4xx responses. The counter lags by a few seconds, and the key is shared with parallel workers, so treat per-class numbers as ±1.

`GET /key` shape (fixture `key/key.json`): `plan` (`"Other"`), `rate_limit_request_per_minute` (500), `monthly_call_credit` (500000), `current_total_monthly_calls`, `current_remaining_monthly_calls`, plus `api_key_rate_limit_request_per_minute`, `api_key_monthly_call_credit` and `api_key_current_total_monthly_calls`.

Error envelopes (fixtures in `errors/`):

| HTTP | Body |
|---|---|
| 400 | `{"status":{"timestamp":"…","error_code":400,"error_message":"Invalid range: window cannot exceed 30 days."}}` |
| 400 | `{"status":{…,"error_code":400,"error_message":"Invalid range: from must be earlier than to."}}` |
| 401 | `{"status":{"error_code":10002,"error_message":"API Key Missing"}}` (an invalid key value, not a missing one) |
| 401 | `{"status":{…,"error_code":10005,"error_message":"interval=5m is exclusive to Enterprise plan customers only. …"}}` (plan-restricted is **401**, not 403) |
| 404 | `{"status":{…,"error_code":404,"error_message":"Not found"}}` |
| 400 (market_chart) | `{"error":"invalid vs_currency"}`: a second shape, with no `status` object |

`429` was **not** triggered on purpose: the key is shared with parallel workers, and a deliberate burst would throttle them. Its envelope is unverified (BL-01). Treat it like the others: `status.error_code`, then retry with backoff.

SDK pitfall: `new Coingecko({ environment: 'pro' })` throws `Ambiguous URL` when `COINGECKO_BASE_URL` is set in the environment. Pass `baseURL: null`, or drop `environment` and use the env base URL.

## 7. `last_trade_timestamp` type

**Answer: a string of unix seconds** (for example `"1713765150"`) on token data, onchain simple price and token pools. Pools that never traded show `"0"`. Token data and simple price omit it or return `null` without `include_inactive_source=true`. Fixtures: `inactive-source/token-inactive.json`, `token-pools-inactive.json`, `simple-price-inactive.json`. The schema accepts a string or an int and coerces to a number (`tests/fixtures/coingecko/schemas.ts`, `unixSeconds`).

## Hourly fiat history (`/coins/solana/market_chart/range`)

`vs_currency` ∈ {usd, inr, eur, gbp, brl, ngn}, `from=1788998400&to=1796428800&interval=hourly` (2026-09-10 … 2026-12-05, 86 days; run 2026-12-05). Each returned **2,065 hourly points**, spaced 3,600,000 ms. All six have hourly history. `ghs` (one of the currencies added in Oct 2026) returns `400 {"error":"invalid vs_currency"}`: no history. Fixtures: `market-chart-range/solana-<vs>-hourly.json` (trimmed to the first 3 and last 2 points; `_trim.points` records the count).

## Calls per median scan

Replay (`scan` step, 2026-12-05): each wallet's own CoinGecko trades and transfers, walked month by month since 2024-01, stand in for the Helius ledger. The planned call pattern (ADR 0006, ledger-driven windows only) is then counted against it:

- wallet trades: one call per page in each 30-day window that has swaps
- one batched simple-price call per 100 mints (dead check)
- one token-pools lookup per inflow mint
- one minute-OHLCV call per (mint, 1,000-minute bucket) of non-swap inflows
- two calls per dead mint for its record

FX is a global cache, so it adds about 0 per scan.

| Wallet | Transactions seen | Trade rows | Inflows | Mints (dead) | Trades calls | Price | Pools | OHLCV | Dead records | **Total** |
|---|---|---|---|---|---|---|---|---|---|---|
| `2CgZUD…` | 330 | 243 | 96 | 89 (26) | 3 | 1 | 11 | 43 | 52 | **110** |
| `2DZUS7…` | 180 | 154 | 86 | 66 (5) | 2 | 1 | 20 | 28 | 10 | **61** |

Scaled linearly to the 500-transaction median, that is about **167–170 calls**, against the 150 assumed in `docs/architecture.md` §1. 500k / 170 ≈ 2.9k uncached scans/month, against 3.3k. The December budget (`docs/budget.md`) moves from about 171k to about 190k calls, 38% of 500k, so it still fits. Correction logged to BL-01. Swaps without a matching CoinGecko row (`own_fill_candle_ref`) add one SOL/USDC second-candle call per 1,000-second cluster. These swaps are not in the counts above because every replayed swap came from a CoinGecko row. M2-08 measures the real unmatched share.

Most of the cost is dead-token records and inflow candles, not wallet trades: a whole wallet's trades took 2–3 calls.

Data by CoinGecko API.
