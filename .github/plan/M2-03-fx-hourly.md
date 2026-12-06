---
title: "M2-03 · FX hourly table; fiat applied at read time; currency list with history"
milestone: "M2 · Core Loop"
labels: ["backend"]
blocked_by: ["M2-02"]
estimate: "3h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-14"]
---

## Context

The product is for traders in India, Brazil, Nigeria, the EU and the UK as well as the US. The demo switches a priced report to INR and then BRL instantly (storyboard scene 4). Prices are stored in USD, and fiat is applied at read time from one global hourly table, so changing currency never triggers a re-scan (ADR 0005, B6 #22).

## Scope

- `src/core/pricing/fx.ts`:
  - **Ratio:** `usd_to_fiat(hour) = solana_<fiat>(hour) / solana_usd(hour)`, taken from the same hourly points.
  - **Conversion:** `toFiat(usdAmount, fiat, ts)` is pure and uses decimal-safe arithmetic.
  - **Lookup:** it uses the hourly point at or before `ts`, within 2 h. Otherwise it returns `fx_gap`, and the UI shows the USD value with an "FX gap" note. A gap is never filled silently.
- `src/adapters/coingecko` FX loader:
  - It calls `/coins/solana/market_chart/range` with `interval=hourly` in chunks of ≤ 100 days, for `usd` and for the fiat.
  - It upserts `fx_hourly (fiat, hour)`, with the source request path and params.
  - Rows older than 3 days are immutable.
  - Only missing hours are fetched.
- `src/core/pricing/currencies.ts` holds the currency list:
  - the 46 fiat currencies CoinGecko supports with history (`docs/research/notes/kickoff-cg-api.md` §5)
  - It excludes the 20 Oct 2026 current-only additions.
  - The source URL and the check date are in a comment.
- Read model: `getFiatValues(scanId, fiat)` joins price assignments with `fx_hourly` at read time. A query parameter `fiat` is added to `GET /api/scans/:id/events`, validated against the list. The default is `usd`.
- A workflow step helper `ensureFx(fiat, fromHour, toHour)` is called by M2-06 for `usd`. Other currencies are loaded lazily on the first read of that fiat, as a background step and never inside the request, while the UI shows "loading rates".
- The label "FX: hourly, CoinGecko" is included in the API response.

## Out of scope

- The currency picker UI and Intl formatting (M2-07 has a minimal switch, M3-06 the full picker).
- Choosing tiers for crypto prices (M2-04, M2-05).

## Acceptance Criteria

- [ ] A fixture-replay test (recorded `market_chart/range` responses for `usd` and `inr`) yields `fx_hourly` rows whose ratio equals `inr/usd` at each hour, to 10 significant figures.
- [ ] `toFiat` unit tests cover three lookups: the exact hour, 59 minutes after it, and a gap above 2 h, which returns `fx_gap`.
- [ ] The currency list test asserts `inr`, `eur`, `gbp`, `brl`, `ngn`, `idr` and `usd` are present, and that `ghs`, `kzt`, `egp` and `xof` are absent.
- [ ] Reading the same scan with `fiat=inr` and then `fiat=brl` starts no new scan and makes no CoinGecko call once the FX rows exist. The test counts adapter calls.
- [ ] An unsupported `fiat` returns 400 `{code:"unsupported_fiat"}`.
- [ ] Live proof: load one year of hourly INR and BRL. Post the call count on the issue (expected ≈ 4 per fiat per year, plus usd).
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/pricing/{fx.ts,currencies.ts}`, `src/adapters/coingecko/fx-loader.ts`, the read-model query in `src/adapters/db/`
- `tests/unit/pricing/fx.test.ts`, `tests/integration/fx-loader.test.ts`, `tests/fixtures/coingecko/market_chart_*.json`

## Validation Gate

```bash
set -euo pipefail
make db-up && pnpm db:migrate   # db-up: `make up` runs next dev in the foreground (BL-01)
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:$((5432 + ${PORT_OFFSET:-0}))/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
env -u COINGECKO_API_KEY pnpm vitest run tests/unit/pricing/fx.test.ts tests/integration/fx-loader.test.ts
./scripts/landing-checks.sh
```

## Handoff

- M2-06 calls `ensureFx("usd", …)` over the scan's time range.
- M2-07 renders values with `fiat` and the FX label.
- M3-06 builds the full picker from `currencies.ts`.
- M3-03 and M3-04 exporters read fiat through `getFiatValues`.
