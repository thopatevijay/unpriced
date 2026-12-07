---
title: "M3-09 · Last-trade unit price for dead records → value at last trade (held × price × hourly FX)"
milestone: "M3 · Records & Exports"
labels: ["backend", "frontend"]
blocked_by: ["M3-01", "M3-02"]
estimate: "4h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10", "P-14"]
---

## Context

The dead-token spec (`docs/design/screens/dead-tokens.md`, `deadTokens.list.col.valueAtLast`) has a column "Value at last trade ({fiat})". M3-02 could not fill it (BL-01 7480918256, M3-01 handoff on #28, M3-02 handoff on #29):
- M3-01's `dead_records` row stores the last trade's USD **volume** (`last_trade_usd`), not a unit price.
- `trades/range` returns `from_token_price_usd` / `to_token_price_usd`, but only for last trades on or after 2026-05-01 (`POOL_TRADES_FLOOR_MS`), and M3-01 does not persist them.
- The day OHLCV close of the last-traded pool is not usable as it is: `ohlc_cache` does not record which side of the pool (base or quote) a candle prices, and the recording step does not check that the token is the base.

So the list shows "Held at last trade" (the amount, exact, from the scan's Helius ledger) and the line "No price at the last trade was recorded, so no value is shown."

**Owner decision 2026-12-07 (option a):** the recording step stores the last trade's unit price; the record shows value = amount held × that price × hourly FX, with a receipt. CoinGecko recording budget granted (below).

Scores on **Usefulness** (a holder sees what the position was worth when the market ended) and **CoinGecko data at work** (trades and OHLCV drive a shown number). Records stay **facts only**: no tax-outcome claim anywhere.

## Scope

- `src/core/records/` (pure):
  - New fact `last_trade_price_usd`: the token's USD unit price at its last non-anomalous trade, plus `last_trade_price_source`:
    - `"trade"`: from that trade's `from_token_price_usd` / `to_token_price_usd` (the side whose token address is the mint) in the `trades/range` response M3-01 already fetches. 0 extra calls.
    - `"day_close"`: only when the last trade is before 2026-05-01 (no `trades/range`). The close of the last-traded pool's day candle for the last-trade day, requested with `token=<mint>` so the candle prices the mint. Never used when a `"trade"` price exists.
  - The fact has receipts XOR sits in `record_coverage` (M3-01's rule). No price is estimated, interpolated or carried from another pool.
  - `valueAtLastTrade(heldRaw, decimals, priceUsd)` returns USD as an exact decimal string (raw u64 maths, no floats until display), or `null` when the held amount is unknown or negative (M3-02's "Not known" case) or the price is in coverage.
- `src/adapters/coingecko/`: the day OHLCV request of the recording step passes `token=<mint>`. The `ohlc_cache` key gains the token side, so a candle cached for one side is never read as the other (migration; `src/db/schema.ts` is a hot file: small diff). The liquidity series (volume) is unchanged.
- `src/workflows/record.ts`: stores `last_trade_price_usd` and `last_trade_price_source` on `dead_records` (migration), with `fact_receipts.last_trade_price_usd`. Idempotent upsert as in M3-01.
- Read side (`src/adapters/db/dead-tokens.ts`, `src/app/scan/[id]/dead/`):
  - The list column becomes "Value at last trade ({fiat})"; the record's Last trade section shows the price, its source label, and the value.
  - Fiat is applied at read time from `fx_hourly` at the last-trade hour, with the same 2-hour rule and `fx_gap` handling as `getFiatValues` (ADR 0005). Label "FX: hourly, CoinGecko".
  - The currency select of M3-06 is wired on both dead pages (BL-01 7480918951 item 9).
  - Source labels: "Price of the last trade (CoinGecko trades)" / "Day close on the last trade day (CoinGecko pool candle)". Copy through `en.json` and the M3-06 i18n path.
  - The receipt drawer/Sources list shows the request (path + params, never the key) and the response hash.
- Exports (M3-04): the generic JSON/CSV record rows carry the derived per-record values only (`last_trade_price_usd`, source, value in the chosen fiat). **Raw CoinGecko responses stay only in test fixtures (`tests/fixtures/coingecko/`; the eval's `tests/fixtures/ground-truth/coingecko/`)**, never in an export, the DB or a page (organiser rule, M0-01: users download only their own derived values, never bulk series).
- Fixtures: re-record the M3-01 set through the adapter into `tests/fixtures/coingecko/records/` so it holds the `token=<mint>` day candles. Keep ≥ 1 token with a last trade on or after 2026-05-01 (`"trade"`) and ≥ 1 before (`"day_close"`).

### CoinGecko budget

- Product cost per scan: 0 extra calls for `"trade"` (same response) and 0 for `"day_close"` (the existing day OHLCV call carries `token=<mint>` instead of a second call).
- Recording budget for this ticket: **≤ 40 live calls**:
  - re-recording the M3-01 fixture set: about 5 calls per token × 4 tokens + 1 `tokens/multi`, ≈ 21
  - one live proof run on a real wallet with a dead token: ≤ 10
  - the rest is retry headroom
- Calls used are posted on the issue (`SPEND_TAG=M3-09`).

## Out of scope

- Tax treatment, loss amounts or any claim about what the value means for the holder: never (facts only).
- Pricing a mint whose last-traded pool gives neither a trade price nor a base-side candle: it stays in `record_coverage` ("No price at the last trade was recorded").
- The other ui-reviewer polish of BL-01 7480918951 and the print-size rule: M3-08.
- Sanitising token metadata: M4-04.

## Acceptance Criteria

- [ ] Unit tests: `"trade"` price picked from the side whose address is the mint (both directions); `"day_close"` used only before 2026-05-01; no price → coverage; `valueAtLastTrade` exact on raw amounts with decimals 0, 6 and 9, and `null` for an unknown/negative held amount (`pnpm vitest run src/core/records`)
- [ ] Fixture replay: every dead token in `tests/fixtures/coingecko/records/` has `last_trade_price_usd` with a receipt or sits in `record_coverage`; the M3-01 receipt test (no fact without a receipt unless in coverage) still passes with the new fact
- [ ] The `ohlc_cache` key includes the token side; a test shows a base-side and a quote-side candle for the same pool and day are stored and read separately
- [ ] Re-running the recording step for the same scan produces identical rows (M3-01 idempotence test extended)
- [ ] The list and record show "Value at last trade ({fiat})"; switching USD → INR on these pages makes no CoinGecko call (scan counter unchanged) and an hour with no FX shows the FX-gap text, never a number (component test + Playwright)
- [ ] Generic JSON/CSV exports carry only the derived values and "Data by CoinGecko API"; `git ls-files | grep -iE 'coingecko.*\.json$' | grep -v '^tests/fixtures/'` lists no raw response
- [ ] `grep -riE "tax|loss|deduct|write.?off|negligible" src/core/records` prints nothing
- [ ] Live calls used ≤ 40, posted on the issue
- [ ] `ui-reviewer` passes against `docs/design/` (list column, record Last trade section, both currencies)

## Deliverables

- `src/core/records/` price fact, value function, tests
- `src/adapters/coingecko/` day OHLCV `token` param; `ohlc_cache` key change
- Migration: `dead_records.last_trade_price_usd`, `last_trade_price_source`; `ohlc_cache` token column
- `src/workflows/record.ts` storage
- Dead list and record pages, currency select, copy in `en.json`
- Re-recorded `tests/fixtures/coingecko/records/` and `tests/fixtures/records/dead-records.json`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/core/records tests/records src/app/scan
pnpm run typecheck && pnpm run lint
! grep -riE "tax|loss|deduct|write.?off|negligible" src/core/records || exit 1
grep -q "last_trade_price_usd" src/db/schema.ts
# raw CoinGecko responses live only under tests/fixtures/ (coingecko/, ground-truth/coingecko/)
! git ls-files | grep -iE 'coingecko.*\.json$' | grep -v '^tests/fixtures/' || exit 1
jq -e '[.rows[] | select(.deadRule != null) | (.lastTradePriceUsd != null) or ((.recordCoverage // []) | index("last_trade_price_usd") != null)] | all' \
  tests/fixtures/records/dead-records.json
```

## Handoff

- **M3-GATE** checks the dead token's record shows a value at last trade (or the coverage line) with a receipt.
- **M3-04 exports** gain the new derived fields; **M4-06** asserts the column in the e2e.
- **M5-02** may describe the value at last trade with its sources (measured, not claimed).
- Update BL-01 7480918256 and 7480918951 item 9 to fixed with this PR.
