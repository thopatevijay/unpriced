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

A token is **dead** when it has had no non-anomalous trade for ≥ 30 days, or its total reserve across all pools is below $100.

### Scan state machine
```
queued ─► reading ─► pricing ─► recording ─► complete | partial (a recording request failed; records name the gaps)
   │         │          │           │
   └─────────┴──────────┴───────────┴──► waiting_for_data (circuit open) ─► resumes at checkpoint
                                     └──► failed (after retries; ranges marked, never silent)
```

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
```
Browser ─ Next.js UI · Wallet Standard (signs close txs locally) · parses the Koinly file locally
  │ HTTPS: REST + polling · BotID
  ▼
Vercel ─ Next.js route handlers ──start──► Vercel Workflow (≤10 checkpointed steps per scan)
  │  /api/rpc proxy (allowlist)               │
  │                                           ├─► Helius RPC (wallet history)      [external, untrusted]
  ▼                                           ├─► CoinGecko Pro API (Analyst)      [external, untrusted, zod-validated]
Neon Postgres: scans · events · legs · price_assignments · receipts · fx_hourly · ohlc_cache · trade_price_cache · dead_records · rate_buckets
```
Trust boundaries:
- browser ↔ API: the wallet address and Koinly rows are untrusted input
- app ↔ vendors: responses are schema-validated
- token metadata is attacker-controlled

## 5. Data model

| Table | Key | Purpose |
|---|---|---|
| `scans` | `id` | Status, coverage, counters, dedupe key (wallet + matched-row hash + day), `expires_at` (30 days) |
| `events` | `(scan_id, signature, ix_index)` | Normalised wallet events |
| `legs` | `(event_id, n)` | Raw amounts and mints |
| `price_assignments` | `leg_id` | Tier, USD unit price, receipt, reason |
| `receipts` | `id` | Request path/params, response hash, pool/DEX/block/candle |
| `fx_hourly` | `(fiat, hour)` | USD→fiat ratio and its source |
| `ohlc_cache` | `(pool, timeframe, ts)` | Normalised candles; immutable once older than 3 days |
| `trade_price_cache` | `tx_signature` | USD prices of matched CoinGecko trades, with the mints they price (matched to legs by mint, as a live trade is) |
| `dead_records` | `(scan_id, mint)` | Facts-only dead-market record |
| `rate_buckets` | `key` | Sliding-window logs for the CoinGecko and Helius limits (ADR 0017); token buckets for per-IP limits |

Indexes cover the core reads: events by `(scan_id, block_time)`, assignments by tier, and the cache keys. Retention: a daily cron deletes expired scans together with their children.

## 6. Events and real-time
State changes and progress counters are written to `scans` in the same transaction as each step's results, so a resumed step is idempotent (upserts on natural keys). The UI polls `GET /api/scans/:id` every 2 s while a scan runs, backs off to 5–10 s after 2 minutes, and stops when the scan is terminal or the tab is hidden.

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
