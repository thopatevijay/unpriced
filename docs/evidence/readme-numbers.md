# README numbers and their sources (M5-02)

Every number in `README.md`, mapped to the evidence file that holds it. Numbers that are product rules or limits (not measurements) cite the code or decision that sets them. Checked 2026-12-08 against `README.md` on branch `feat/m5-02-readme-for-judges-08-12-2026`.

Not listed: ordinals (list steps 1–7), dates, ports and parameter values inside example commands and receipts, ids in URLs, and HMRC section numbers.

## Measured

| README number | Section | Source |
|---|---|---|
| "over 30 pages of errors" (quote) | Problem | [`m2-gate/links.md`](m2-gate/links.md), the 2025-03-26 Koinly feedback row (quote found on the page) |
| "only added to CG 30 days ago" (quote) | Problem | [`m2-gate/links.md`](m2-gate/links.md), the Koinly staff forum row (quote checked word for word) |
| "$0 in proceeds" (quote) | Problem | [`m2-gate/links.md`](m2-gate/links.md), the CoinTracker support row |
| 68.67% of about 18.67M pump.fun tokens | Problem | [`m2-gate/links.md`](m2-gate/links.md), the CoinGecko research row ("68.67", "18.67" found in the browser) |
| 208 transactions (pump.fun trader) | How CoinGecko API is used, Accuracy | [`load-test.md`](load-test.md), "CoinGecko calls per scan" table; [`helius-gtfa.md`](helius-gtfa.md) §7 |
| 26 calls on the recorded path; 26 to 53 per scan with 20 at once | How CoinGecko API is used | [`load-test.md`](load-test.md), "CoinGecko calls per scan (steady)" table and the steady row (`26–53`) |
| about 167 to 170 calls for a 500-transaction wallet | How CoinGecko API is used | [`coingecko-live.md`](coingecko-live.md), "Calls per median scan" |
| 450 requests a minute (shared limit) | How CoinGecko API is used | [`load-test.md`](load-test.md), "Limits: CoinGecko 450 requests a minute (shared bucket)" |
| slot 111,491,819 | How Solana is used | [`helius-gtfa.md`](helius-gtfa.md) §4 |
| 5 accounts closed, 9 left untouched, 3,839,325 lamports reclaimed = simulated | How Solana is used | [`devnet-close.md`](devnet-close.md), "Accounts closed (5)", "Accounts excluded (9)", "Lamports" |
| 390 swaps from 6 real public wallets | Accuracy | [`accuracy.md`](accuracy.md), header "Sample" |
| coverage 97.95% (1765/1802); 37 left: 19 `no_market`, 18 `multi_asset` | Accuracy | [`accuracy.md`](accuracy.md), "Results" and "Pricing coverage, tier mix and needs_review reasons" |
| ratio exactness 100.00% (487/487) | Accuracy | [`accuracy.md`](accuracy.md), "Results" |
| own-fill reference USD 100.00% (233/233) | Accuracy | [`accuracy.md`](accuracy.md), "Results" |
| bound 0.46%; 95.22% (219/230) inside it | Accuracy | [`accuracy.md`](accuracy.md), "own_fill_candle_ref error and the published bound" |
| 20 scans at once; p95 134.4 s / 145.8 s / 233.0 s; 10% throttled; 60 s outage | Accuracy | [`load-test.md`](load-test.md), "Numbers" table and scenario headings |
| within 3 minutes 100% / 100% / 70%, none failed; 6 of 20 miss it in the outage (20 − 14) | Accuracy | [`load-test.md`](load-test.md), "SLO over this run" (outage: 20 eligible, 14 within, 0 failed) |
| answered 404 and counted | Accuracy | [`load-test.md`](load-test.md), "Recording gaps" (an HTTP status, not a measurement) |
| keyless e2e and run-path results | Accuracy | [`run-paths.md`](run-paths.md) |

## Product rules and limits (set, not measured)

| README number | Section | Where it is set |
|---|---|---|
| dead: no trade for 30 days, or under $100 across all markets | Solution | `docs/architecture.md` §2 ("A token is dead when…"); `src/core/records/dead-rule.ts` (`DEAD_NO_TRADE_MS`, `DEAD_RESERVE_USD`) |
| at most 10 checkpointed steps per scan | Architecture | ADR 0002; [`load-test.md`](load-test.md) "10 workflow steps per scan (ADR 0002)" |
| `per_page=300`, `limit=1000` in receipts | How CoinGecko API is used | the adapters' request parameters (`src/adapters/coingecko/`), recorded in [`coingecko-live.md`](coingecko-live.md) |

Data by CoinGecko API.
