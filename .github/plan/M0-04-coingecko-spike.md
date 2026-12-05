---
title: "M0-04 · CoinGecko integration spike: wallet depth, trades/range, OHLCV, include_inactive_source, hourly fiat, /key credits → fixtures"
milestone: "M0 · Recon & Bootstrap"
labels: ["recon", "blocker-risk"]
blocked_by: ["M0-00"]
estimate: "5h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-14"]
---

## Context

"CoinGecko data at work" is a rubric criterion, and "CoinGecko only mentioned" is a disqualifier.
The pricing engine's evidence tiers (`own_fill`, `own_fill_candle_ref`, `implied_fill`,
`same_block`, `candle`, `inactive_source`, `needs_review`) each depend on a CoinGecko endpoint
behaving the way the docs suggest. Seven behaviours can only be settled with a live Analyst key
(`docs/research/notes/kickoff-cg-api.md` §10). This spike settles them, measures calls per scan
against the 500k/month budget, and records real responses as fixtures so the market adapter and
the pricing engine are built and tested against real data.

## Scope

Using the official SDK `@coingecko/coingecko-typescript` 9.1.0 (`environment: 'pro'`) where it
covers the endpoint, against wallets and mints from M0-03's set where possible:

Answer each "only a live key can verify" item, one section each in the evidence file:
1. **Wallet trades/transfers depth** (`/onchain/networks/solana/wallets/{address}/trades` and
   `/transfers`): page back in 30-day windows; is there a floor? Does `pnl` cover all time?
2. **Wallet trades coverage**: are non-signer fills, pump.fun bonding-curve trades and multi-hop
   Jupiter routes included (one row per hop?). Match rows to M0-03 transactions by signature.
3. **Earliest `from`** on `/onchain/networks/solana/pools/{pool}/trades/range` (can we fetch 2024 trades?).
4. **Pool OHLCV** on a dead pool and on a pre-graduation pump-fun bonding-curve pool; whether
   `second` candles exist for old dates or only recent ones; `minute` fallback.
5. **`include_inactive_source` horizon**: "regardless of age" vs "up to 1 year".
6. **Credit cost per call** (`GET /key` deltas around each call) and the exact JSON error envelope
   for 400/401/404/429 (and code `10005` plan-restricted if hit).
7. **`last_trade_timestamp`** type (string or int).

Also record:
- `/coins/solana/market_chart/range` with `vs_currency` in USD, INR, EUR, GBP, BRL, NGN at hourly
  granularity for a past 90-day range (the FX design: fiat = USD × hourly ratio); note which
  currencies have history
- `GET /key` response shape (for the 50/80% credit alerts)
- **Calls per scan estimate**: replay one median M0-03 wallet through the planned call pattern
  (ledger-driven windows only) and count calls; confirm or correct ~150 calls per median scan

Recording: `scripts/spikes/record-coingecko.ts` writes to `tests/fixtures/coingecko/<endpoint>/`
with a `manifest.json` (path, params, recordedAt, credits used). The key header is never written.
Bodies are trimmed to the rows tests need (no bulk series beyond what a test asserts), mindful of
the "no resale" terms. A vitest guard fails if any fixture contains `x-cg-pro-api-key` or the value
of `COINGECKO_API_KEY`. A replay test parses every fixture with zod schemas the market adapter
(M2-02) will reuse.

Findings go to gitignored `docs/recon/coingecko.md`. Anything code will cite goes to
`docs/evidence/coingecko-live.md` with dated requests (path + params, never the key), and each of
the 7 items in `docs/research/notes/kickoff-cg-api.md` §10 is marked answered with a link to it.

## Out of scope

- The market adapter, token buckets, cache and circuit breaker: M2-02
- FX hourly table: M2-03
- Pricing tiers: M2-04 / M2-05
- Claiming the key (owner, M0-00)

## Acceptance Criteria

- [ ] `docs/evidence/coingecko-live.md` answers all 7 items with a dated request each; none left "unknown" without a logged BL-01 entry
- [ ] Fixtures exist for: wallet trades, wallet transfers, pool trades/range, pool OHLCV (dead pool, bonding-curve pool, `second` and `minute`), an `include_inactive_source` call, `market_chart/range` hourly for ≥ 3 fiat currencies, `/key`, and at least one error envelope
- [ ] At least one wallet-trade row is matched by signature to an M0-03 transaction, with slot == `block_number`
- [ ] Measured calls per median scan recorded; the 500k/month arithmetic in `docs/architecture.md` §1 confirmed or a correction logged to BL-01
- [ ] `pnpm vitest run tests/fixtures/coingecko` passes offline with no key set
- [ ] No fixture or doc contains the key (`./scripts/check-no-secrets.sh` and the vitest guard pass)

## Deliverables

- `scripts/spikes/record-coingecko.ts`
- `tests/fixtures/coingecko/**` (+ `manifest.json` per folder), `tests/fixtures/coingecko/fixtures.test.ts`
- `docs/evidence/coingecko-live.md` (tracked), `docs/recon/coingecko.md` (gitignored)
- `docs/research/notes/kickoff-cg-api.md` §10 items marked answered (gitignored notes)

## Validation Gate

```bash
set -e
for d in wallet-trades wallet-transfers pool-trades-range pool-ohlcv market-chart-range key; do
  ls tests/fixtures/coingecko/$d/*.json >/dev/null || { echo "missing fixtures: $d"; exit 1; }
done
env -u COINGECKO_API_KEY pnpm vitest run tests/fixtures/coingecko
! grep -rli 'x-cg-pro-api-key' tests/fixtures/coingecko docs/evidence || exit 1
for n in 1 2 3 4 5 6 7; do grep -qE "^## ?$n\b|^### ?$n\b|Item $n" docs/evidence/coingecko-live.md || echo "item $n not answered"; done
git check-ignore -q docs/recon/coingecko.md
./scripts/check-no-secrets.sh
```

## Handoff

- **M2-02** reuses the zod schemas, the error envelope, the measured credit cost and the `/key` shape.
- **M2-03** needs the list of fiat currencies with hourly history.
- **M2-04 / M2-05** need: wallet-trade coverage (which swaps get `own_fill` vs `own_fill_candle_ref`), the `second`-candle horizon, the bonding-curve OHLCV result and the `include_inactive_source` horizon.
- **M2-08** needs the matched trade rows for the ground-truth set.
- **M4-05** needs the `/key` response shape for credit alerts.
