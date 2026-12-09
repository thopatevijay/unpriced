# Unpriced

**Paste a Solana wallet. Every trade your tax tool can't price gets an exact, sourced price in your currency.**

Data by CoinGecko API.

Live app: **https://unpriced-app.vercel.app** · Built for the CoinGecko × Superteam "Long Tail" hackathon, Consumer Apps track.

## Problem
Tax tools price tokens from coin listings. Most Solana long-tail tokens (pump.fun launches, tokens that died before any listing, airdrops) never get a listing. So the tool shows pages of "missing price" errors, or quietly counts the token as worth $0.

What people say, in their own words:

| Who | What they hit | Source |
|---|---|---|
| A Solana memecoin trader on Koinly | "show a lot of 'Missing market price' errors … the manual workaround is not feasible for me" | [Koinly feedback board](https://feedback.koinly.io/bug-reports-public/p/solana-api-some-trades-with-fee-refunds-other-fees-are-not-merged-memecoins) |
| Another Koinly user | "over 30 pages of errors that require manual correction" | [Koinly feedback board](https://feedback.koinly.io/feature-requests/p/koinly-significant-data-inaccuracies-time-spent-fixing-exceeds-tax-prep-benefit) |
| CoinTracker, on assets it can't price | "it assumes $0 in proceeds at disposal" | [CoinTracker support](https://support.cointracker.com/hc/en-us/articles/19701527932177) |
| Koinly staff, on new tokens | "If the token was only added to CG 30 days ago, Koinly won't be able to import the prices any earlier than this as the data isn't available" | [Koinly forum](https://discuss.koinly.io/t/solana-token-pricing-questions/21014) |
| Anyone still holding a dead token (UK) | HMRC asks the holder to show the token became "worthless or of 'negligible value' while owned" | [HMRC Cryptoassets Manual, CRYPTO22500](https://www.gov.uk/hmrc-internal-manuals/cryptoassets-manual/crypto22500) |

The scale: CoinGecko's own research found that 68.67% of about 18.67M pump.fun tokens had their last bonding-curve trade on the day they launched ([CoinGecko research](https://www.coingecko.com/research/publications/average-lifespan-of-pumpfun-tokens)). Most of these tokens are never listed, so a tax tool has no price for them. (Each quote and number above was checked against its page: [`docs/evidence/m2-gate/links.md`](docs/evidence/m2-gate/links.md).)

## Solution
1. **Paste a wallet** (any public Solana address). If you use Koinly, you can also drop in its "Missing prices" export. Your browser reads that file; it is never uploaded.
2. **Scan.** Unpriced reads every transaction of the wallet from the Solana ledger and shows live progress.
3. **The fix list.** Every event that has no reliable market price is listed, largest value first, in your currency.
4. **The receipt.** Click any price to see where it came from: your transaction, the CoinGecko record it was matched to (the exact request, never a key) and public links to check it yourself.
5. **Dead tokens.** A token whose market ended gets a printable record of facts: when it last traded, how much money is left in its markets, and the sources.
6. **Export.** Koinly Custom Prices (guided, one file per token), Awaken and KoinX CSV, a CoinTracker checklist, and generic CSV/JSON.
7. **Clean up.** Empty token accounts still hold a small rent deposit in SOL. Unpriced builds the transaction that closes them; you sign it in your own wallet and get the SOL back.

**Evidence tiers.** Every price says how it was found, strongest first:

| Tier | In plain words |
|---|---|
| `own_fill` | Your own swap: the exact amounts you traded, times the USD price CoinGecko recorded for that same trade |
| `own_fill_candle_ref` | Your own swap ratio, times the SOL/USDC market price at that second or minute (when CoinGecko has no record of the trade) |
| `implied_fill` | A token-for-token swap: price the side that has a market, then derive the other side from your exact ratio |
| `stable_reference` | USDC, USDT and SOL only: CoinGecko's hourly coin price at that time |
| `same_block` | Other trades in the same market within a minute of your event |
| `candle` | The token's market price (open/high/low/close candle) at the time of the event, including markets that have since died and pump.fun bonding curves |
| `inactive_source` | Used only after the token's last trade: its last market price, labelled with how many days before your event it was |
| `needs_review` | No reliable price. Shown with the reason, never hidden and never guessed |

**The dead rule:** a token counts as dead when it has had no trade for 30 days or more, or when the money left across all its markets is below $100.

**Facts only, not tax advice.** Unpriced finds prices and states where each came from. It does not compute tax, fill in a return or say what a loss is worth.

## Why now
- **CoinGecko can price dead tokens.** The `include_inactive_source` parameter (16 Dec 2025) returns a token's last market price and `last_trade_timestamp` even after every market has gone quiet ([CoinGecko API changelog](https://docs.coingecko.com/changelog)).
- **CoinGecko reads Solana wallets.** Wallet trades and wallet token transfers for Solana (1 Dec 2026) let Unpriced match a user's own swap to CoinGecko's record of it ([CoinGecko API changelog](https://docs.coingecko.com/changelog)).
- **2026 reporting rules.** From 1 Jan 2026, crypto exchanges in the EU ([DAC8, European Commission](https://taxation-customs.ec.europa.eu/taxation/tax-transparency-cooperation/administrative-co-operation-and-mutual-assistance/directive-administrative-cooperation-dac/dac8_en)) and the UK ([Cryptoasset Reporting Framework, GOV.UK](https://www.gov.uk/government/publications/cryptoasset-reporting-framework/implementation-of-the-cryptoasset-reporting-framework-carf)) collect user and transaction data for tax authorities. Self-custody wallets are still declared by the user, with whatever prices they can find.

## Architecture
```mermaid
flowchart TB
  subgraph Browser
    UI["Next.js pages"]
    Wallet["Your wallet"]
  end
  subgraph Vercel
    Api["Next.js API"]
    Wf["Scan workflow"]
    Cron["Daily crons"]
  end
  Helius["Helius RPC"]
  CG["CoinGecko API"]
  PG[("Neon Postgres")]
  UI -->|"scan, polling, fix list"| Api
  Api -->|"start scan"| Wf
  Api -->|"read-only RPC"| Helius
  Wf -->|"wallet history"| Helius
  Wf -->|"trades, OHLCV, FX"| CG
  Api --> PG
  Wf --> PG
  Cron --> PG
  Cron -->|"credit check"| CG
```
Text version: the browser talks to the Next.js API on Vercel, which starts a Vercel Workflow scan (read, price, record) that reads wallet history from Helius, prices it with CoinGecko and writes to Neon Postgres; your own wallet signs and sends cleanup transactions. Detail: [system design](docs/architecture.md).
- **A pure core.** All pricing, ledger and record logic lives in `src/core` with no framework, SDK or I/O imports (an ESLint rule enforces it). Vendors sit behind adapters, so the core is tested on recorded real data.
- **Durable scan steps.** A scan runs as at most 10 checkpointed Vercel Workflow steps, never inside a web request. A vendor outage parks the scan in `waiting_for_data`, and it resumes where it stopped.
- **USD stored, your currency at read time.** Prices are stored in USD. Your currency comes from an hourly CoinGecko rate when you view the results ("FX: hourly, CoinGecko"), so switching currency is instant and makes no new market call.

More: [system design](docs/architecture.md) · [decision records (ADRs)](docs/adr/) · [security model](docs/security.md).

## How CoinGecko API is used
CoinGecko is the market-data source for every price, record and currency in the product. Each priced event stores a receipt with the request path and parameters (never the key), the time it was fetched and a hash of the response.

| Endpoint family | What it powers in Unpriced | Example receipt (path + params) |
|---|---|---|
| `/onchain/networks/solana/wallets/{wallet}/trades` | `own_fill`: matches your swap to CoinGecko's record of the same transaction and takes its USD price | `GET /onchain/networks/solana/wallets/21Nhije…SxM2Hk/trades?from=1793635835&per_page=300&to=1794270466` |
| `/onchain/networks/solana/pools/{pool}/trades/range` | `same_block` prices, and the last trades on a dead token's record | `GET /onchain/networks/solana/pools/58oQCh…/trades/range?from=1777593600&to=1777594200&per_page=300` |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{second,minute,hour,day}` | `candle` and `own_fill_candle_ref` prices (dead and bonding-curve pools included), and the daily volume chart on a dead-token record | `GET /onchain/networks/solana/pools/58oQCh…/ohlcv/second?aggregate=1&before_timestamp=1796471730&limit=1000` |
| `/onchain/networks/solana/tokens/{mint}/pools` | Picks the market to price a token from, including inactive pools | `GET /onchain/networks/solana/tokens/H8Cp2v…/pools?include_inactive_source=true` |
| `/onchain/simple/networks/solana/token_price/{mints}` | `last_trade_timestamp` and reserves for the dead check, and the `inactive_source` tier | `GET /onchain/simple/networks/solana/token_price/H8Cp2v…?include_inactive_source=true&include_total_reserve_in_usd=true` |
| `/onchain/networks/solana/tokens/multi/{mints}` | Token data for the dead-token records (last trade, money left in its markets) | `GET /onchain/networks/solana/tokens/multi/H8Cp2v…?include_inactive_source=true` |
| `/onchain/networks/solana/tokens/{mint}/info` | The CoinGecko coin id, so a receipt can link the coin's public page | `GET /onchain/networks/solana/tokens/H8Cp2v…/info` |
| `/onchain/networks/solana/pools/{pool}` | A pump.fun bonding curve's details on a dead-token record | `GET /onchain/networks/solana/pools/4iJBde…` |
| `/coins/{id}/market_chart/range` | Hourly rates for your currency, and the `stable_reference` tier for USDC, USDT and SOL | `GET /coins/solana/market_chart/range?vs_currency=inr&from=1788998400&to=1796428800&interval=hourly` |
| `/key` | Credit monitoring: an alert before the monthly plan runs out (no receipt; it prices nothing) | `GET /key` |

**Calls per scan.** CoinGecko is called only for time windows that contain the wallet's own events, and results are cached. On the recorded pump.fun trader wallet (208 transactions), a scan made 26 CoinGecko calls on the recorded path, and 26 to 53 per scan with 20 scans running at once ([load test](docs/evidence/load-test.md)). The planning estimate from the first spike was about 167 to 170 calls for a 500-transaction wallet ([CoinGecko live evidence](docs/evidence/coingecko-live.md), "Calls per median scan"). Every call goes through one shared rate limit of 450 requests a minute.

Data by CoinGecko API.

## How Solana is used
- **The wallet's own ledger.** Helius `getTransactionsForAddress` returns the wallet's full history, token accounts included, in pages. It is the source of truth for every amount: Unpriced reads raw on-chain amounts (whole numbers plus decimals, never floating point) and nets out fees, tips, rent and platform-fee legs ([Helius evidence](docs/evidence/helius-gtfa.md)).
- **`history_coverage`.** Each scan says how complete its history is: `complete`, `pre_2022_gap` (the wallet has transactions before slot 111,491,819, before which Solana's token-balance owner data cannot prove that every token account was seen) or `truncated` (over the size cap). The gap is shown to the user ([Helius evidence §4](docs/evidence/helius-gtfa.md)).
- **Token-2022 scaled amounts.** Some Token-2022 tokens (tokenized stocks) show a scaled amount. Unpriced prices the unscaled on-chain amount, because CoinGecko quotes these tokens per unscaled unit, and uses the multiplier only to show the holder's share count ([Token-2022 evidence](docs/evidence/token2022-scaled-ui-amount.md)).
- **Closing empty token accounts, signed by you.** The browser builds SPL Token and Token-2022 `closeAccount` instructions (and `harvestWithheldTokensToMint` where a transfer fee is withheld) for accounts with a zero balance only, from an instruction allowlist. The connected wallet must be the scanned wallet; the transaction is simulated first; your wallet signs it. Unpriced never signs and never burns ([ADR 0008](docs/adr/0008-close-empty-accounts.md)). On devnet, the proof run closed 5 empty accounts, left 9 others untouched and reclaimed 3,839,325 lamports, equal to the simulated amount ([devnet proof](docs/evidence/devnet-close.md)). On mainnet, the demo video shows a burner wallet closing its one empty USDC account in the production app: 1,488,440 lamports back, the simulated amount ([transaction](https://explorer.solana.com/tx/3njTWeeU5tD8QpYzTZVNwduzRQiuzsEc1vfHtqwKfdHDJcAvpD2MRPbxjRK6cirdMqMdCoeJJwav7YfQbDZwbNVC)).
- **LiteSVM tests.** `pnpm test:chain` runs the close transactions against the real SPL Token and Token-2022 programs in LiteSVM, a local Solana runtime.

## Demo
- Live app: https://unpriced-app.vercel.app (try the demo wallet `21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk`, a real public wallet)
- A finished demo scan: https://unpriced-app.vercel.app/scan/tz4a7qqjad1frqk90pasqvyjkb0065cq
- Video (2:45): https://youtu.be/VpsJ6Cnxu7o

Screenshots from production, demo scan of the public wallet above:

**The fix list and a receipt.** A swap priced `own_fill`: the exact amounts, the SOL price at that second, and the CoinGecko trade it was matched to.

![Fix list with an own_fill receipt open](docs/screenshots/fix-list-receipt.png)

**A dead-token record.** Facts only: the rule met, the last trade, the money left in its markets, each with numbered sources.

![Dead-token market record](docs/screenshots/dead-token-record.png)

**Koinly guided export.** One Custom Prices file per token, biggest value first, with the steps to import it.

![Koinly Custom Prices guided export](docs/screenshots/koinly-export.png)

## Accuracy and evidence
Measured numbers only. Each links to the file that holds it.

- **Ground-truth eval** on 390 swaps from 6 real public wallets, against on-chain amounts and the raw CoinGecko trade records ([accuracy report](docs/evidence/accuracy.md)):
  - Pricing coverage (token movements not left as `needs_review`): **97.95%** (1765/1802). The 37 left are shown to the user with a reason: 19 `no_market`, 18 `multi_asset`.
  - Own-fill ratio exactness: **100.00%** (487/487).
  - Own-fill reference USD taken exactly from the CoinGecko trade: **100.00%** (233/233).
  - `own_fill_candle_ref` against the CoinGecko trade USD: within the published bound of 0.46% on **95.22%** (219/230).
- **Load test**, 20 scans at once of the 208-transaction pump.fun trader, recorded responses, local stack ([load test](docs/evidence/load-test.md)): p95 scan time **134.4 s** steady, **145.8 s** with 10% of CoinGecko answers throttled, **233.0 s** with a 60 s CoinGecko outage. Scans within 3 minutes: 100%, 100% and 70% (none failed).
  - Limits of this test: it replays one wallet only, and requests the recordings lack are answered 404 and counted, so its CoinGecko load is higher than a live run of the same scans.
  - Under a CoinGecko outage the 3-minute target is missed for 6 of 20 concurrent scans; they wait and finish, none fail.
- **Keyless end-to-end test and run paths:** [run-path evidence](docs/evidence/run-paths.md).
- **Koinly import:** a Koinly Custom Prices file from Unpriced imported with **0 errors** (1 token, 2 rows); Koinly's missing-price count fell from **14 to 12** for that token's 2 transactions ([import result](docs/evidence/user-feedback.md#koinly-import-result)). No external user testing was done. The Koinly Custom Prices format and Koinly's matching rule were tested on a Koinly account ([Koinly evidence](docs/evidence/koinly-custom-prices.md)).

## Future vision
- **Next:** an accountant workspace; tax-tool integrations (Unpriced as a price-provider plug-in); more chains through CoinGecko's onchain networks; DeFi events (liquidity pools, staking); year-end valuation statements.
- **Later:** a "price oracle for the past" API for tax software and auditors, with evidence tiers as a standard; fair-value statements for DAO and startup treasuries.
- **Business:** per-wallet consumer pricing in filing season, accountant seats, and a B2B API that sells into Koinly, CoinTracker and Awaken.

## How to run
Prerequisites: Node 24 (`.nvmrc`), pnpm 10 (`corepack enable` picks the pinned version), Docker (for local Postgres 17), git.

**1. The hosted app.** Open https://unpriced-app.vercel.app and paste a wallet. Nothing to install.

**2. Your own stack, with your own keys.**
```bash
git clone <this repository's URL> unpriced && cd unpriced
pnpm install --frozen-lockfile
cp .env.example .env          # then fill in the values below
make db-up                    # Postgres 17 in Docker, waits until healthy (needed before migrating)
DATABASE_URL_UNPOOLED=postgres://postgres:postgres@localhost:5432/unpriced pnpm db:migrate
make up                       # Postgres (already up) + the app on http://localhost:3000, in the foreground
```
`pnpm db:migrate` runs `drizzle-kit`, which does not read `.env`, so the local database URL is passed on the command line. `make up` runs the app in the foreground, which is why the database is started and migrated first. `pnpm install` may warn that some packages' build scripts were ignored; that is expected and harmless.

Set in `.env` (names only; never commit values):
- `COINGECKO_API_KEY`: your CoinGecko Pro API key (the onchain wallet-trades endpoints need the Analyst plan or higher).
- `COINGECKO_BASE_URL`: already set to `https://pro-api.coingecko.com/api/v3`.
- `HELIUS_API_KEY`: your Helius key (the Free plan works).
- `DATABASE_URL` and `DATABASE_URL_UNPOOLED`: both `postgres://postgres:postgres@localhost:5432/unpriced` for the local Docker database.
- Optional: `SOLANA_RPC_URL` (another mainnet RPC), `SOLANA_DEVNET_RPC_URL` (devnet close proofs only), `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` (error tracking), `CRON_SECRET` (the daily jobs), `LOG_LEVEL`, and the limits `SCAN_MAX_CG_CALLS`, `SCAN_MAX_TRANSACTIONS`, `CG_RPM_LIMIT`, `HELIUS_RPS_LIMIT`, `SCAN_DAILY_CAP` (defaults are in code).

`make down` stops both. `make up` with `PORT_OFFSET` set to 300 shifts the ports (app 3300, Postgres 5732; use that port in the URLs above) so several checkouts can run side by side. Path 3 takes the same variable: `PORT_OFFSET` set to 300 (Postgres 5732; the e2e replay server then listens on 4200, that is 3900 plus the offset).

**3. The end-to-end test, with no keys.**
```bash
pnpm exec playwright install chromium   # once
make db-up
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm test:e2e
```
It starts the real app against a replay server of recorded real responses and fails on any call to a real vendor. At CoinGecko's request, this public repository does not include CoinGecko's recorded responses ([ADR 0016](docs/adr/0016-public-snapshot-without-coingecko-responses.md)). Without them, `pnpm test:e2e` still runs, and each test that needs a CoinGecko response is skipped: the start-up line `[replay] replay-set folders absent (ADR 0016): …` says why, and each skipped test's reason names `pnpm fixtures:record`. To run those too, record the responses once with your own key, then replay them with no key:
```bash
pnpm fixtures:record                    # needs COINGECKO_API_KEY in .env; calls CoinGecko only for missing responses
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm test:e2e
```
The test injects a few vendor outages on purpose, so the log shows some expected errors (a 404 `MarketError`, an `ensureFxStep` `FatalError`) while the run passes.

Other checks: `make check` (lint, including the `src/core` import boundary, typecheck and unit tests) and `pnpm test:chain` (LiteSVM).

What skips in this public repository, and why: it has no CoinGecko responses ([ADR 0016](docs/adr/0016-public-snapshot-without-coingecko-responses.md)), and these checks replay them, so each says it skipped with the message "CoinGecko response fixtures are not in the public snapshot (ADR 0016); run in the private repo":
- `pnpm test`: the 35 test files listed in `tests/helpers/cg-fixtures.ts` and 12 single tests in other files (`pnpm exec vitest run --reporter=verbose` lists each). Lint, typecheck, the other unit tests and `pnpm test:chain` run in full.
- `pnpm eval:accuracy` prints `SKIPPED` and exits 0; the [accuracy report](docs/evidence/accuracy.md) is the last run measured in the private build repo, whose CI runs all of these.
- `pnpm test:e2e`, as described above (`pnpm fixtures:record` brings back the e2e only).

## What's new since 1 Dec 2026
Everything in this repository was built from 1 Dec 2026 for the Long Tail hackathon.
Its commit history is the build's, filtered ([ADR 0016](docs/adr/0016-public-snapshot-without-coingecko-responses.md)); the [build log](docs/build-log.md) lists every merged pull request and milestone gate by date; the [issues log](docs/issues-log.md) lists the plan behind it, ticket by ticket.

## Licence
MIT. See [LICENSE](LICENSE).
