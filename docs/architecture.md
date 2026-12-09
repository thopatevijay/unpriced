# Unpriced: system design

Unpriced prices the Solana trades that tax tools cannot. A user pastes a wallet. Unpriced reads the wallet's own transactions, prices every event that has no reliable market price, and shows exactly where each number came from. Swaps are priced from the user's own fill; other events use pool data, including dead and bonding-curve pools. Every price is labelled with an evidence tier. Dead tokens get a facts-only record. Results export to the user's tax tool.

Decisions are recorded as ADRs in [`docs/adr/`](adr/); this page links to them and does not repeat them.

## 1. Requirements

Known values cite a source. Assumed values say how they will be validated.

| Area | Requirement | Status |
|---|---|---|
| Functional | Paste or connect a wallet → scan → fix list with evidence tiers → receipt per price → dead-token records → exports (Koinly Custom Prices, Awaken CSV, KoinX CSV, CoinTracker checklist, generic CSV/JSON, printable record) → close empty token accounts (user-signed) | Known: product dossier |
| Load | ~50 scans/day at launch; 5,000/day at 100× | Assumed: measured from the launch week |
| Wallet size | Median 500 transactions, p95 5,000, 20,000 supported. A pre-flight count runs before any market-data call | Corrected in M0-03: the tail is far heavier (≥ 14k common among active traders, ≥ 40k seen), so over-cap wallets get `truncated` coverage (docs/evidence/helius-gtfa.md §7) |
| Market data budget | CoinGecko Analyst: 500k calls/month, 500 RPM. ~150 calls per median scan ≈ 3.3k scans/month. Hard cap per scan | Known (plan). M0-04 measured 110 (330 tx) and 61 (180 tx) calls per scan, ≈ 170 scaled to the 500-tx median ≈ 2.9k scans/month (BL-01; `docs/evidence/coingecko-live.md`) |
| History budget | Helius Free: 1M credits/month, 10 RPS; `getTransactionsForAddress` costs 10 credits per 100 transactions | Known; verified on Free in M0-03 (both modes; signatures 10 credits flat per page) |
| Job budget | Vercel Workflow (Hobby): 50k events/month. A scan is 3 steps = 9 events (≈ 5,500 scans/month); the ≤10-step ceiling is 23 events (≈ 2,100 scans/month) | Measured in M1-03 (Local World event log, 5 live wallets); Vercel's billed count is checked at the gates |
| Latency | p95 scan ≤ 3 min for wallets with ≤ 2k transactions; scan work is async. (LCP ≤ 1.5 s dropped by the owner 2026-12-06; measured production median 1,659 ms, #16) | Target |
| Availability | 99%. A lost scan re-runs idempotently. RPO 24 h, RTO 1 h | Target (free tiers) |
| Data | USD prices per event; scans deleted after 30 days; cache holds normalised values only | Design |
| Privacy | No accounts and no PII. Wallet addresses are public. Koinly exports are parsed in the browser and never uploaded | Design (GDPR / India DPDP minimal) |
| Global | Every fiat currency with CoinGecko price history; Intl formatting; i18n keys from day one, English at launch; WCAG 2.2 AA | Design |
| Budget | $0/month at launch. After 31 Dec 2026 a paid CoinGecko plan is required. 100× ≈ $300–500/month | Known plans; 100× estimated |
| Feedback loops | Local check ≤ 2 min, PR CI ≤ 5 min, DB reset ≤ 1 min | Target, measured in M0-02 |

## 2. Domain model

Modules are bounded contexts in `src/core` (pure; no framework, SDK or I/O imports), with adapters at the edges in `src/adapters`.

| Module | Owns |
|---|---|
| `ledger` | Normalising the wallet's own transactions into events and legs |
| `market` | Port for market data (CoinGecko adapter) and the normalised cache |
| `pricing` | Evidence-tier price assignment (pure) |
| `records` | Dead-market records (facts only) |
| `exports` | Export formatters (pure) |
| `cleanup` | Close-empty-accounts plan (built and signed in the browser) |
| `scans` | Orchestration and scan state |

### Entities and invariants
- **Scan**: `id` (unguessable), `wallet`, `status`, `history_coverage` (`complete` · `pre_2022_gap` · `truncated(reason)`), `pricing_coverage` (needs-review counts by reason), progress counters.
- **WalletEvent**: `signature`, `slot`, `block_time`, `kind`, `legs[]`. Event kinds:
  - `swap`, `transfer_in`, `transfer_out`, `airdrop_like`
  - `fee`, `tip`, `rent_deposit`, `rent_refund`, `close`
  - `failed_tx`, `spam`

  **Invariant:** the legs net exactly to the wallet's observed balance deltas for the transaction.
- **Leg**: `mint`, `raw_amount` (u64 as string), `decimals`, `direction`, `ui_multiplier` (Token-2022 scaled amount, or null).
  - **Invariant:** pricing uses the unscaled amount (`raw_amount / 10^decimals`). CoinGecko onchain trades quote ScaledUiAmount tokens per unscaled unit, so the multiplier is display-only (share count) and never enters a price (M0-05, `docs/evidence/token2022-scaled-ui-amount.md` §4).
- **PriceAssignment**: one per leg. `usd_unit_price`, `tier`, `receipt_id`, `reason` (for needs-review).
  - **Invariant:** every tier except `needs_review` has a receipt.
- **Receipt**: endpoint path and parameters (never a key), `fetched_at`, response hash, pool, DEX, block, candle time, liquidity. Links to public GeckoTerminal and CoinGecko pages.
- **FxHourly**: `(fiat, hour)` → USD-to-fiat ratio. Global table; fiat is applied when results are read.
- **DeadMarketRecord**: `mint`, `last_trade_at`, liquidity series, `reserve_usd_now`, pool status, top-holder share, security flags. Facts only, with no tax-outcome claim.
- **CloseAccountPlan**: candidate empty accounts and lamports per account. Never signed server-side.

### Evidence tiers (strongest first)

| Tier | Rule |
|---|---|
| `own_fill` | Exact ratio of the reference amount moved by the swap instruction (fee, tip, rent and platform-fee legs excluded) to the token amount, × the matched CoinGecko trade's USD price |
| `own_fill_candle_ref` | The same exact ratio × the canonical SOL/USDC pool candle at that second or minute, when no CoinGecko trade record matches |
| `implied_fill` | Token→token swap: price the more liquid leg, then derive the other from the exact ratio |
| `stable_reference` | Reference coins only, by mint: USDC and USDT here, SOL after `candle` (when no earlier tier, canonical candle included, priced it: every SOL leg before 2026-04-30T23:00Z). CoinGecko's own hourly coin price (`/coins/{id}/market_chart/range`), the last point at or before the block time and at most 2 h older (ADR 0014, ADR 0015) |
| `same_block` | Trades in the same pool within the same block or ±1 minute. Pool trades/range only has data from 2026-05-01 (M0-04), so earlier events skip this tier |
| `candle` | Pool OHLCV at the event time. The pool is chosen from the token's pools, including inactive and bonding-curve pools |
| `inactive_source` | Only for events after the token's `last_trade_timestamp`. Labelled "last market price, N days before" |
| `needs_review` | No reliable price, with a reason: `multi_asset`, `scaled_token`, `budget`, `no_market`, `history_gap`, … |

The order the pricing engine tries them (`TIER_CHAIN` in `src/core/pricing/tiers.ts`, run by `assignPrice` in `engine.ts`). The first tier that prices a leg wins; `stable_reference` appears twice because USDC/USDT run before the pool tiers and SOL runs after `candle`:

```mermaid
flowchart TD
  Leg["A leg of a wallet event"] --> Spam{"Spam event?"}
  Spam -->|"yes"| NRSpam["needs_review: spam_excluded"]
  Spam -->|"no"| Multi{"Trade leg of a multi-asset swap?"}
  Multi -->|"yes"| NRMulti["needs_review: multi_asset"]
  Multi -->|"no"| T1["own_fill"]
  T1 -->|"no price"| T2["own_fill_candle_ref"]
  T2 -->|"no price"| T3["implied_fill"]
  T3 -->|"no price"| T4["stable_reference: USDC, USDT"]
  T4 -->|"no price"| T5["same_block"]
  T5 -->|"no price"| T6["candle"]
  T6 -->|"no price"| T7["stable_reference: SOL"]
  T7 -->|"no price"| T8["inactive_source"]
  T8 -->|"no price"| NR["needs_review, with a reason"]
```
Text version: spam legs and multi-asset trade legs go straight to `needs_review`; every other leg tries own_fill, own_fill_candle_ref, implied_fill, stable_reference (USDC/USDT), same_block, candle, stable_reference (SOL), inactive_source, and ends in `needs_review` if none prices it. A priced Token-2022 scaled leg whose multiplier is unknown is then moved to `needs_review` `scaled_token`.

A token is **dead** when it has had no non-anomalous trade for ≥ 30 days, or its total reserve across all pools is below $100.

### Scan state machine
The legal transitions are `canTransition` in `src/core/scans/state.ts`; the workflow (`src/workflows/scan.ts`) checks it before every write.

```mermaid
stateDiagram-v2
  [*] --> queued: POST /api/scans
  queued --> reading: readStep
  reading --> pricing: priceStep
  pricing --> recording: recordStep
  recording --> complete
  recording --> partial: a record request failed
  reading --> waiting_for_data: circuit open
  pricing --> waiting_for_data: circuit open
  recording --> waiting_for_data: circuit open
  waiting_for_data --> reading: resume at checkpoint
  waiting_for_data --> pricing: resume at checkpoint
  waiting_for_data --> recording: resume at checkpoint
  queued --> failed
  reading --> failed
  pricing --> failed
  recording --> failed
  waiting_for_data --> failed
  complete --> [*]
  partial --> [*]
  failed --> [*]
```
Text version: queued → reading → pricing → recording → complete or partial. Any running state may park in `waiting_for_data` and resume in the state it left. Any non-terminal state may end `failed` (`error_code`: `start_failed`, `scan_not_found`, `step_ceiling`, `illegal_transition`, `step_failed`). Today only the price step parks a scan, and a price step that still fails after its retries does not fail the scan: `priceFallbackStep` marks the unpriced legs `needs_review` `budget` and the scan goes on to recording. `reading` and `pricing` each run as several chunked steps under the same status.

## 3. Decisions

| Area | Decision | ADR |
|---|---|---|
| Architecture style | Modular monolith: one Next.js app with a pure `src/core` | [0001](adr/0001-modular-monolith.md) |
| Async work | Vercel Workflow, ≤ 10 checkpointed steps per scan, behind a `JobRunner` port | [0002](adr/0002-vercel-workflow-scans.md) |
| Data | Neon Postgres (HTTP driver) + Drizzle | [0003](adr/0003-neon-postgres-drizzle.md) |
| History source | Helius `getTransactionsForAddress` is the system of record for the wallet's own transactions | [0004](adr/0004-helius-history-source.md) |
| Pricing | Evidence tiers; USD stored, fiat applied at read time from an hourly table | [0005](adr/0005-evidence-tier-pricing.md) |
| Market-data use | Ledger-driven CoinGecko windows, normalised cache, shared rate limiter, per-scan cap | [0006](adr/0006-coingecko-usage-and-cache.md) |
| Exports | Koinly Custom Prices, Awaken/KoinX CSV, CoinTracker checklist, generic CSV/JSON, print-CSS record | [0007](adr/0007-export-formats.md) |
| Cleanup | Close empty accounts only; instruction allowlist; built and signed in the browser | [0008](adr/0008-close-empty-accounts.md) |
| Security | No accounts, unguessable IDs, BotID, rate limits, RPC proxy allowlist, CSP, untrusted metadata | [0009](adr/0009-security-model.md) |
| Live updates | Client polling with backoff | [0010](adr/0010-polling-progress.md) |
| Judge run paths | Hosted app; `make up` with your own key; `pnpm test:e2e` replaying recorded real responses. No demo mode | [0011](adr/0011-judge-run-paths.md) |
| AI | None: deterministic and traceable | [0012](adr/0012-no-llm.md) |

## 4. System diagram

**(a) Request and scan path**

```mermaid
flowchart TB
  subgraph Browser
    UI["Next.js pages"]
    Poll["Polling client"]
  end
  subgraph Api["Next.js API on Vercel"]
    Create["POST /api/scans"]
    Status["GET /api/scans/:id"]
    Events["GET .../events"]
  end
  subgraph Wf["Vercel Workflow scan"]
    ReadS["readStep"]
    PriceS["priceStep"]
    RecordS["recordStep"]
    Fallback["priceFallbackStep"]
    Fail["failStep"]
  end
  PG[("Neon Postgres")]
  UI -->|"wallet address"| Create
  Create -->|"insert queued"| PG
  Create -->|"start run"| ReadS
  ReadS --> PriceS
  PriceS --> RecordS
  PriceS -.->|"retries spent"| Fallback
  Fallback --> RecordS
  ReadS -.->|"error"| Fail
  RecordS -.->|"error"| Fail
  ReadS -->|"events, legs"| PG
  PriceS -->|"prices, receipts"| PG
  RecordS -->|"dead records"| PG
  Fail -->|"status failed"| PG
  Poll -->|"every 2 to 10 s"| Status
  Poll -->|"fix list pages"| Events
  Status --> PG
  Events --> PG
```
Text version: the home page sends the wallet to `POST /api/scans`. That route validates it (zod), checks Vercel BotID and the per-IP limit, returns today's scan for the same wallet (dedupe, 24 h scan cache), enforces the daily cap, inserts the scan as `queued` and starts `scanWorkflow`. The workflow runs `readStep` (chunked; Helius history into events and legs), `priceStep` (chunked; price assignments and receipts; may park in `waiting_for_data`) and `recordStep` (dead-token records; ends `complete` or `partial`), checkpointing to Neon Postgres after each step. A price step that still fails after its retries goes to `priceFallbackStep` (unpriced legs become `needs_review` `budget`) and the scan continues. Any other step error goes to `failStep`, which marks the scan `failed`. The browser polls `GET /api/scans/:id` (every 2 s, backing off to 5 then 10 s) and reads the fix list from `GET /api/scans/:id/events`.

**(b) Integrations and operations**

```mermaid
flowchart TB
  subgraph Browser
    Cleanup["Cleanup page and wallet"]
  end
  subgraph Vercel
    Steps["Scan workflow steps"]
    Rpc["POST /api/rpc"]
    FxWf["fxWorkflow"]
    CronB["Budget cron"]
    CronR["Retention cron"]
    HeliusAd["Helius adapter"]
    CgAd["CoinGecko adapter"]
  end
  subgraph External["External services"]
    Helius["Helius RPC"]
    CG["CoinGecko Pro API"]
    Sentry["Sentry"]
    Solana["Solana network"]
  end
  Cleanup -->|"blockhash, simulate"| Rpc
  Cleanup -->|"signs and sends"| Solana
  Steps -->|"wallet history"| HeliusAd
  Rpc -->|"allowlisted calls"| HeliusAd
  HeliusAd -->|"shared limit"| Helius
  Steps -->|"trades, OHLCV, facts"| CgAd
  FxWf -->|"FX hourly"| CgAd
  CronB -->|"credit usage"| CgAd
  CgAd -->|"shared limit"| CG
  CronB -->|"warms demo scan"| Steps
  Steps -->|"failures, long waits"| Sentry
  CronB -->|"credit alerts"| Sentry
  CronR -->|"SLO breach"| Sentry
```
Text version: the read step calls Helius `getTransactionsForAddress` through the Helius adapter. The `/api/rpc` proxy (method allowlist `getLatestBlockhash`, `getMultipleAccounts`, `getSignatureStatuses`, `simulateTransaction`; per-IP limit) goes through the same adapter and the same shared limit (`helius:global` in `rate_buckets`). The price and record steps, `fxWorkflow` (started in the background when a read asks for a currency whose hourly rates are missing) and the budget cron's `/key` credit reading all call CoinGecko through one adapter with the shared rate limit, a circuit breaker, a per-scan call cap and zod validation. On the cleanup page, the user's own Wallet Standard wallet signs and sends the close transactions (`/api/rpc` has no send method). The daily crons are `GET /api/cron/budget` (credit usage with 50% / 80% alerts; warms the demo scan) and `GET /api/cron/retention` (computes the scan SLO, then deletes expired scans from Neon Postgres). Sentry receives `scan_failed` events, waits over 10 minutes, SLO breaches and credit alerts.

Trust boundaries:
- browser ↔ API: the wallet address and Koinly rows are untrusted input
- app ↔ vendors: responses are schema-validated
- token metadata is attacker-controlled

## 5. Data model

```mermaid
erDiagram
  scans ||--o{ events : "has"
  events ||--o{ legs : "has"
  legs ||--o| price_assignments : "priced by"
  receipts |o--o{ price_assignments : "cited by"
  scans ||--o{ dead_records : "has"
  scans ||--o{ scan_market_requests : "logs"
  receipts |o--o{ trade_price_cache : "cited by"
  receipts ||--o{ ohlc_cache_windows : "cited by"
  scans {
    text id PK
    text wallet
    enum status
    enum history_coverage
    jsonb pricing_coverage
    text dedupe_key UK
    timestamptz expires_at
  }
  events {
    bigint id PK
    text scan_id FK
    text signature
    int ix_index
    timestamptz block_time
    enum kind
  }
  legs {
    bigint id PK
    bigint event_id FK
    smallint n
    text mint
    numeric raw_amount
    smallint decimals
    enum direction
  }
  price_assignments {
    bigint leg_id PK, FK
    decimal usd_unit_price
    enum tier
    bigint receipt_id FK
    text reason
  }
  receipts {
    bigint id PK
    text endpoint
    jsonb params
    text response_sha256
    text pool
    timestamptz fetched_at
  }
  dead_records {
    text scan_id PK, FK
    text mint PK
    timestamptz last_trade_at
    decimal reserve_usd_now
    jsonb receipt_ids
  }
  scan_market_requests {
    text scan_id PK, FK
    text key PK
    text kind
    jsonb result
  }
  trade_price_cache {
    text tx_signature PK
    text pool
    decimal from_token_usd
    decimal to_token_usd
    bigint receipt_id FK
  }
  ohlc_cache_windows {
    text pool PK
    text timeframe PK
    text token PK
    timestamptz before_ts PK
    bigint receipt_id FK
  }
  ohlc_cache {
    text pool PK
    text timeframe PK
    text token PK
    timestamptz ts PK
    decimal c
  }
  fx_hourly {
    text fiat PK
    timestamptz hour PK
    decimal usd_to_fiat
    text source_path
  }
  rate_buckets {
    text key PK
    decimal tokens
    timestamptz_array grants
  }
```
Text version: a scan has many events, an event has many legs, and each leg has at most one price assignment, which cites a receipt (required unless the tier is `needs_review`). A scan also has dead-token records and a log of its market requests; all of these are deleted with the scan. The shared caches (`trade_price_cache`, `ohlc_cache_windows` → receipts; `ohlc_cache`), `fx_hourly`, `rate_buckets` and `app_meta` (not drawn) outlive scans. Source: `src/db/schema.ts`.

| Table | Key | Purpose |
|---|---|---|
| `scans` | `id` | Status, coverage, counters, dedupe key (wallet + matched-row hash + day), `expires_at` (30 days) |
| `events` | `(scan_id, signature, ix_index)` | Normalised wallet events |
| `legs` | `(event_id, n)` | Raw amounts and mints |
| `price_assignments` | `leg_id` | Tier, USD unit price, receipt, reason |
| `receipts` | `id` | Request path/params, response hash, pool/DEX/block/candle |
| `fx_hourly` | `(fiat, hour)` | USD→fiat ratio and its source |
| `ohlc_cache` | `(pool, timeframe, token, ts)` | Normalised candles; immutable once older than 3 days |
| `ohlc_cache_windows` | `(pool, timeframe, token, before_ts, lim)` | Which OHLCV request a set of cached candles answered, and its receipt |
| `trade_price_cache` | `tx_signature` | USD prices of matched CoinGecko trades, with the mints they price (matched to legs by mint, as a live trade is) |
| `dead_records` | `(scan_id, mint)` | Facts-only dead-market record |
| `scan_market_requests` | `(scan_id, key)` | Normalised result of each CoinGecko request of a scan, so a resumed price step repeats none |
| `rate_buckets` | `key` | Sliding-window logs for the CoinGecko and Helius limits (ADR 0017); token buckets for per-IP limits |
| `app_meta` | `key` | Bootstrap key/value table written by the M0 hello workflow |

Indexes cover the core reads: events by `(scan_id, block_time)`, assignments by tier, and the cache keys. Retention: a daily cron deletes expired scans together with their children.

## 6. Events and real-time
State changes and progress counters are written to `scans` in the same transaction as each step's results, so a resumed step is idempotent (upserts on natural keys). The UI polls `GET /api/scans/:id` every 2 s while a scan runs, backs off to 5–10 s after 2 minutes, and stops when the scan is terminal or the tab is hidden.

One scan, end to end:

```mermaid
sequenceDiagram
  actor User
  participant Browser
  participant Api as Next.js API on Vercel
  participant Wf as Vercel Workflow
  participant Helius as Helius RPC
  participant CG as CoinGecko Pro API
  participant DB as Neon Postgres
  User->>Browser: paste a wallet address
  Browser->>Api: POST /api/scans with the wallet
  Api->>Api: zod, BotID, per-IP limit, dedupe, 24 h cache, daily cap
  Api->>DB: insert scan, status queued
  Api->>Wf: start scanWorkflow
  Api-->>Browser: 202 with id and status
  Browser->>Browser: open /scan/id
  loop readStep chunks, status reading
    Wf->>Helius: getTransactionsForAddress
    Wf->>DB: upsert events and legs, checkpoint
  end
  loop priceStep chunks, status pricing
    Wf->>CG: trades, OHLCV, pools, coin prices
    Wf->>DB: price assignments and receipts, checkpoint
    opt circuit open
      Wf->>DB: status waiting_for_data
      Wf->>Wf: durable sleep, then resume
    end
  end
  Wf->>CG: token and pool facts for dead tokens
  Wf->>DB: dead records, status complete or partial
  loop every 2 s, backing off to 10 s, until terminal
    Browser->>Api: GET /api/scans/id
    Api->>DB: read status and counters
    Api-->>Browser: status and progress
  end
  Browser->>Api: GET /api/scans/id/events
  Api->>DB: fix-list page, fiat applied from fx_hourly
  Api-->>Browser: events with tiers and receipts
  Browser-->>User: fix list
```
Text version: the browser creates the scan with `POST /api/scans` (202 with its id), the Vercel Workflow reads history from Helius, prices from CoinGecko (parking in `waiting_for_data` if the circuit opens) and writes dead-token records, while the browser polls `GET /api/scans/:id` until the scan is terminal and then loads the fix list from `GET /api/scans/:id/events`.

## 7. Data and consistency
Postgres is the system of record. Scan state and results are strongly consistent (CP). Caches are derived and rebuildable. Past-dated cache entries become immutable once they are older than 3 days.

## 8. Security
A STRIDE threat model lives in `docs/security.md` (M4-04). Key controls:
- No accounts; scan IDs are unguessable
- Vercel BotID and per-IP limits on scan creation
- A cap on CoinGecko calls per scan; scan results cached per wallet for 24 h
- Keys are server-side only; `/api/rpc` allows only read and simulate methods
- CSP with nonces on dynamic routes
- Token symbols sanitised and CSV formula injection guarded
- Close-account transactions are built from an instruction allowlist, and the connected wallet must equal the scanned wallet
- gitleaks and dependency scanning in CI

## 9. Reliability, observability and SLOs
- Every outbound call has a timeout, backoff with jitter (honouring `Retry-After`), a shared per-vendor rate limit (a sliding-window log in Postgres, ADR 0017), and a circuit breaker that parks the scan in `waiting_for_data`.
- Logging: pino JSON logs carry `scanId` and `step`. Sentry tracks errors.
- Per-scan metrics: calls, duration, tier mix.
- **SLO:** 95% of scans with ≤ 2k transactions complete within 3 minutes. A Sentry alert fires on breach and on 50% / 80% CoinGecko credit use.

## 10. On-chain
- There is no custom program.
- The browser builds SPL Token / Token-2022 `closeAccount` (and `harvestWithheldTokensToMint`) instructions for empty accounts. The user's wallet signs them.
- They are tested in LiteSVM against the real token programs and proven on devnet.
- Mainnet transactions are only ever signed by the user.

## 11. Scaling story and cost at 100×
- 100× ≈ 5,000 scans/day ≈ 150k scans/month.
- CoinGecko: ~150 calls per scan, minus cache hits (estimated 40% at that scale) ≈ 13.5M calls/month. That needs an Enterprise plan or a caching agreement. Cost scales with CoinGecko plan pricing.
- Helius: ~150k scans × ~50 credits ≈ 7.5M credits → paid plan (~$49–499).
- Vercel Workflow: 150k × 30 = 4.5M events → Pro with usage pricing.
- Neon: storage stays bounded by 30-day retention (≈ 150k scans × ~200 KB ≈ 30 GB) → Neon Launch/Scale.
- The app tier is stateless and scales horizontally on Vercel.
- Launch cost is $0; at 100×, about $300–500/month plus CoinGecko.
