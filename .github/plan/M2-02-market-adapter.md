---
title: "M2-02 · Market adapter: zod-validated CG client, shared token buckets, normalised cache, per-scan call cap, circuit breaker"
milestone: "M2 · Core Loop"
labels: ["backend", "blocker-risk"]
blocked_by: ["M1-GATE"]
estimate: "6h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-04", "P-06", "P-10", "P-14"]
---

## Context

The rubric criterion "Coingecko data at work" asks for ≥6 distinct CoinGecko endpoint families, each backed by a receipt. The Analyst key gives 500 RPM and 500k calls/month, and it is shared by every worker, the product and the judges' week (ADR 0006). A leaked key disqualifies the entry. This adapter is the only door to CoinGecko: it validates responses, rate-limits calls, caches results and caps spending per scan.

## Scope

- `src/core/market/port.ts` defines the `MarketData` port. It is pure, with domain types only:
  - `walletTrades(wallet, token, from, to)`, with 30-day windows enforced and cursor paging
  - `poolTradesRange(pool, from, to)`
  - `tokenPools(mint, {includeInactive})`
  - `poolOhlcv(pool, timeframe, aggregate, beforeTs, limit)`, for second, minute and hour
  - `tokenPrices(mints[])`, giving `last_trade_timestamp` and `total_reserve_in_usd`, with `include_inactive_source`
  - `pool(address)` and `tokenInfo(mint)`
  - `marketChartRange(coinId, vsCurrency, from, to, interval)`
  - `keyUsage()` (`GET /key`)
- `src/adapters/coingecko/` implements the port:
  - Contracts are in `docs/research/notes/kickoff-cg-api.md`.
  - It uses `@coingecko/coingecko-typescript` 9.1.0 where it covers an endpoint, and plain `fetch` otherwise.
  - The base URL comes from `COINGECKO_BASE_URL`.
  - The key from `COINGECKO_API_KEY` is sent only in the `x-cg-pro-api-key` header.
- Every response is validated with zod. A schema mismatch raises a typed error, and the receipt records it. No unvalidated data reaches `src/core`.
- Reliability:
  - Every call has a timeout.
  - Retries use exponential backoff with full jitter and honour `Retry-After`.
  - Calls go through the shared Postgres token bucket `coingecko` at `CG_RPM_LIMIT` (default 450 RPM), built on M1-02's `rate-bucket.ts`.
  - A circuit breaker opens after N consecutive 5xx or 429 responses. The caller then parks the scan as `waiting_for_data`, and it resumes at the checkpoint.
- Per-scan call cap (`SCAN_MAX_CG_CALLS`):
  - The adapter counts the scan's calls on `scans.cg_calls`.
  - Past the cap it returns a typed `BudgetExceeded`. Callers mark the remaining legs needs_review "budget".
- Normalised cache (B6 #8). Raw bodies are never stored.
  - `ohlc_cache` is keyed `(pool, timeframe, ts)`.
  - `trade_price_cache` is keyed `tx_signature`.
  - A cached value is used only when it is immutable: older than 3 days at fetch time. Newer data is re-fetched.
- `src/core/market/receipt.ts` builds receipts:
  - endpoint path, params with no key, `fetched_at` and the response SHA-256
  - pool / dex / block / candle ts / liquidity where present
  - public GeckoTerminal and CoinGecko page links
- Fixture replay:
  - Tests replay the M0-04 recordings under `tests/fixtures/coingecko/`.
  - Missing endpoint fixtures are recorded live with the recorder (post the call count).
- Logging: calls are logged with path, status, duration and scanId, never with the key or the query string carrying it.

## Out of scope

- Which windows, pools or candles to request (M2-05, M2-06).
- The FX table (M2-03).
- Credit alerts at 50/80% (M4-05).
- The 24 h wallet cache (M4-05).

## Acceptance Criteria

- [ ] Each port method has a fixture-replay test that parses a recorded real response into domain types. There are ≥ 9 method tests, covering ≥ 6 endpoint families.
- [ ] A fixture with a field removed fails zod validation with a typed error, and nothing is written to the cache.
- [ ] Rate test: 20 concurrent calls with `CG_RPM_LIMIT=60` never exceed 1 call/s in any 1 s window. The test measures timestamps against the docker Postgres bucket.
- [ ] A 429 with `Retry-After: 2` delays the retry by ≥ 2 s. Five consecutive 503s open the breaker, and the call returns `CircuitOpen` without a network attempt.
- [ ] With `SCAN_MAX_CG_CALLS=3`, the 4th call for that scan returns `BudgetExceeded`, and `scans.cg_calls == 3`.
- [ ] Cache test:
  - A candle older than 3 days is read from `ohlc_cache` on the second request with 0 network calls.
  - A candle from today is re-fetched.
- [ ] Key hygiene: a test runs every method with a sentinel key value and asserts the sentinel is absent from:
  - receipts
  - cache rows
  - logs
  - error messages
- [ ] Live proof: one call per method family with the real key, run once. Post the call count and the `GET /key` remaining credits before and after on the issue (numbers only, no key).
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/market/{port.ts,receipt.ts,types.ts}`
- `src/adapters/coingecko/{client.ts,schemas.ts,cache.ts,breaker.ts}`
- `tests/unit/market/*.test.ts`, `tests/integration/coingecko-adapter.test.ts`, `tests/fixtures/coingecko/*.json`

## Validation Gate

```bash
set -euo pipefail
make db-up && pnpm db:migrate   # db-up: `make up` runs next dev in the foreground (BL-01)
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:$((5432 + ${PORT_OFFSET:-0}))/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
env -u COINGECKO_API_KEY pnpm vitest run tests/unit/market tests/integration/coingecko-adapter.test.ts
! grep -rn "x_cg_pro_api_key" src/ || exit 1
./scripts/landing-checks.sh
```

## Handoff

- M2-03 uses `marketChartRange`.
- M2-04 uses `walletTrades` and `poolOhlcv` for the canonical SOL/USDC pool. The pool address is recorded in `.dev-refs.md` by M0-04.
- M2-05 uses `poolTradesRange`, `tokenPools`, `poolOhlcv` and `tokenPrices`.
- M2-06 handles `BudgetExceeded` and `CircuitOpen`.
- M4-05 uses `keyUsage`.
- Post the endpoint-family list on the issue. It feeds the README's "How Coingecko API is used" section.
