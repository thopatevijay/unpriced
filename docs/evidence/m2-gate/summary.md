# M2-GATE evidence: storyboard scenes 1–4 on production

Run 2026-12-07 against `https://unpriced-wheat.vercel.app` with `tests/e2e/gate-m2.prod.spec.ts` (3 passed). Every number below was read from production's own API during the run (`*/gate-m2.json`). Data by CoinGecko API.

## The demo wallet and the scan

- **Demo wallet:** `21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk`, a real public wallet. It is the M0-03 `jupiter-multihop` recording and is in the M2-08 ground-truth set.
  - It was chosen over `3v1tQuLu…` because that wallet's `implied_fill` legs are all on SOL→token swaps; this one has a token→token swap.
- **Scan id:** `jqmarqaarn3564dyp8dppebtxbhatys2`. A person started it in a real browser through the production UI.
  - Production BotID blocks automated `POST /api/scans` (BL-01 7442929943), so the spec opened `/scan/<id>` via `GATE_SCAN_ID`.

| Measure | Value |
|---|---|
| Status / history coverage | `complete` / `complete` |
| Transactions read | 494 of 494 |
| Wall time (`createdAt` → `updatedAt`) | **20.2 s** (05:00:39.901Z → 05:01:00.137Z); limit 3 min for ≤ 2k tx |
| CoinGecko calls | 33 |
| Helius credits | 80 |
| Workflow steps | 3 (ceiling 10) |
| Token movements priced | 912 of 912 (needs_review: 0) |
| Fix list events | 494. Before: 121 events moved a token other than SOL, USDC or USDT. After: 0 still need review |
| Tier mix (events, by main movement) | candle 373 · own_fill 109 · same_block 10 · implied_fill 2 |
| Tier mix (legs, local live scan of the same wallet) | candle 679 · own_fill 219 · same_block 11 · implied_fill 3 |

Workflow events per scan are not exposed by the app's API. The Vercel dashboard has them.

`GET /api/scans/:id` returns `pricingCoverage: {}` for this scan. That is expected: the status route returns only the needs_review counts by reason (`src/app/api/scans/handlers.ts`), and this scan has none. The tier mix is in the events route's `summary.tiers`.

## Scene 3: scan → fix list → own_fill receipt

- `scene-3/scene3-2-fix-list.png`: the finished scan's fix list.
- `scene-3/scene3-3-receipt-own-fill-token.png`: the storyboard receipt.
  - Swap `XBz4rvNa…Enca`: "1.224 SOL for 22.71M tokens".
  - Tier `own_fill`, CoinGecko trade `solana_465095631_XBz4rvNa…Enca_40_1793751236`.
- `scene-3/scene3-4-receipt-own-fill-sol-links.png`: the SOL side of the same swap.
  - Also `own_fill`, with the same trade.
  - It carries all three public links. Token-side receipts carry a CoinGecko coin link only when the coin id is known (`src/core/scans/receipt-links.ts`), so that receipt shows "CoinGecko coin page: none in this scan's data".

Public link status, as a non-browser client:

| Link | URL | Final run (Node fetch) | Earlier run (Playwright request) |
|---|---|---|---|
| GeckoTerminal pool | https://www.geckoterminal.com/solana/pools/4ToQR2zisW7JmPM1zSo5daeUe6pw6DeJadVGFrnrijWQ | 200 | 200 |
| CoinGecko coin | https://www.coingecko.com/en/coins/wrapped-solana | 403 `cf-mitigated: challenge` | 200 |
| Solscan tx | https://solscan.io/tx/XBz4rvNaSTM5deeo9FUNNqB8cxPLo2TjbFFF92D6LH4ZUAs8SDu6NwXptAU782EERHBJEhFjfyQtwqGdeY1Enca | 403 `cf-mitigated: challenge` | 200 |

coingecko.com and solscan.io sit behind Cloudflare's bot challenge. Depending on the client they answer 200 or a 403 challenge; browsers get the page (see `links.md`). The final run checks links with Node's fetch so that no third-party page body enters the trace.

## Scene 4: currency, airdrop, token→token

- `scene-4/scene4-1-currency-inr.png` and `scene4-2-currency-brl.png` show the first row going **$152.55 → ₹14,453.90 → R$837.27**.
  - The label reads "FX: hourly, CoinGecko".
  - **0** `POST /api/scans` were made (`requests.log` holds every request to the app).
- `scene-4/scene4-3-receipt-airdrop-same_block.png`: the airdrop `4m1FH6FJ…zfFE` (`airdrop_like`), priced `same_block`.
  - The recorded ground-truth eval prices the same airdrop by `candle`.
- `scene-4/scene4-4-receipt-implied-fill.png`: the token→token swap `2MsdX2vA…o9rZ`, "0.0195 Xsc9qv… for 749K 6Y3uW1…".
  - The 6Y3uW1 side is `implied_fill`. It was priced from the Xsc9qv side (`own_fill`) by the exact swap ratio.

## Keys

- `key-scan/gate-m2.json`: the 103 production responses the run captured were searched for key patterns, with 0 hits. The patterns cover CoinGecko's key header (both spellings), a `CG-` key, a Helius RPC URL carrying a key and any key query parameter.
- The evidence folder was grepped for the same patterns. There were no matches outside the spec's own source copy inside the traces. That copy builds the patterns from parts.
- The env-value grep (plan Validation Gate, last line) is run by the gate owner.

## Observed once

In one earlier run, production's `GET /api/scans/:id/events?limit=50&view=fix&fiat=usd` did not answer within 30 s:
- the list stayed "Loading…" and the scene 4 drawer check timed out;
- the request before it took 5.4 s.

The next run passed with every call under 1 s. This is recorded here, not hidden; it was not reproduced.

## Files

`scene-3/`, `scene-4/` and `key-scan/` each hold the run's Playwright trace (`trace.zip`, opened with `pnpm exec playwright show-trace`) and screenshots. `key-scan/` also holds `gate-m2.json` and `requests.log`. `links.md` covers scenes 1–2.
