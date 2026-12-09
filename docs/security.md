# Security: STRIDE threat model

Unpriced has no accounts and stores no personal data. A wallet address is public, the Koinly file never leaves the
browser, and a scan is deleted 30 days after it was made. What it does have is a paid API budget (CoinGecko,
Helius), token metadata that attackers write, a browser path to Solana RPC, a signing flow for closing empty token
accounts, and a scheduled cleanup job. This document lists the threats to each surface, the control for each, and the
test or evidence that proves the control works. Decisions: [ADR 0009](adr/0009-security-model.md) (security model),
[ADR 0008](adr/0008-close-empty-accounts.md) (cleanup), [architecture](architecture.md).

Every link in the table points at a file in this repo. The M4-04 validation gate checks that each one exists, and
M4-GATE re-runs the limit and retention tests (`pnpm vitest run tests/security`).

## Surfaces and trust boundaries

| Surface | Untrusted input | Boundary |
|---|---|---|
| Paste → scan (`POST /api/scans`) | the wallet address, the caller's IP, bot traffic | zod schema, BotID, per-IP bucket, daily cap |
| Scan job (Vercel Workflow) | Helius and CoinGecko responses | zod schemas in the adapters; per-scan call and transaction caps |
| Read (`GET /api/scans/:id`, events, exports) | the scan id, query params | strict id pattern, zod query schemas |
| Export (CSV, JSON, Koinly Custom Prices) | token symbols written into files a spreadsheet opens | the one metadata sanitiser, then the CSV formula guard |
| Cleanup sign (browser wallet) | the transaction the page asks the user to sign | instruction allowlist, zero-balance accounts only (ADR 0008) |
| `/api/rpc` (M4-01) | any JSON-RPC body from a browser | method allowlist and limits, owned and tested by M4-01 |
| Koinly file (browser only) | a CSV of any size and content | Web Worker caps; nothing is uploaded |
| Token metadata | names, symbols, URIs set by whoever minted the token | identify by mint; `sanitizeTokenText` everywhere it is shown |
| Cron routes (`/api/cron/*`, `/api/internal/*`) | anyone who finds the URL | `Authorization: Bearer $CRON_SECRET`, otherwise 401 |

## STRIDE table

| # | Surface | STRIDE | Threat | Control | Proof |
|---|---|---|---|---|---|
| 1 | Paste → scan | Spoofing | A script poses as a browser to start scans and spend the budget | Vercel BotID on `POST /api/scans`; a bot verdict gets 403 before any limit or insert | [scan-limits.test.ts](../tests/security/scan-limits.test.ts) (BotID test), [botid/check.ts](../src/adapters/botid/check.ts) |
| 2 | Paste → scan | Denial of service | One client floods scans | Per-IP token bucket: 5 scans per hour, the 6th gets 429 with `Retry-After`; the IP is stored only as a SHA-256 | [scan-limits.test.ts](../tests/security/scan-limits.test.ts) (per-IP test), [limits.ts](../src/core/scans/limits.ts) |
| 3 | Paste → scan | Denial of service | Many clients together exhaust the month's credits | Global daily cap (`SCAN_DAILY_CAP` = 100), 503 once reached; 24 h wallet cache and credit alerts in M4-05 | [scan-api.test.ts](../tests/integration/scan-api.test.ts), [coingecko-live.md](evidence/coingecko-live.md) |
| 4 | Scan job | Denial of service | One wallet with a huge history spends the CoinGecko budget | `SCAN_MAX_CG_CALLS` per scan: no call past the cap; every leg left unpriced becomes `needs_review` "budget", and the scan still finishes | [scan-limits.test.ts](../tests/security/scan-limits.test.ts) (CG cap test), [price-step.test.ts](../tests/integration/price-step.test.ts) |
| 5 | Scan job | Denial of service | A bot-sized wallet spends the Helius budget and Workflow steps | `SCAN_MAX_TRANSACTIONS` (newest first): the scan stores exactly the cap and says `truncated (tx_cap)`; ≤ 10 Workflow steps per scan | [scan-limits.test.ts](../tests/security/scan-limits.test.ts) (tx cap test), [read-step.test.ts](../tests/integration/read-step.test.ts) |
| 6 | Read | Information disclosure | Someone enumerates scan ids to read other people's scans | Ids carry 160 bits from the CSPRNG (≥ 128 required), no timestamp or counter; the API rejects anything off the strict pattern | [payload-and-ids.test.ts](../tests/security/payload-and-ids.test.ts), [ids.ts](../src/core/scans/ids.ts) |
| 7 | Read | Tampering | Crafted query params reach SQL | zod schemas on every param; Drizzle parameterised queries only | [api-schemas.test.ts](../tests/unit/scans/api-schemas.test.ts), [api-schemas.ts](../src/core/scans/api-schemas.ts) |
| 8 | Scan job, logs | Information disclosure | The CoinGecko or Helius key leaks into logs or error messages | Logger redaction of key params, auth headers, bodies and keyed URLs; adapters never log a URL with the key | [logger.test.ts](../src/adapters/logging/logger.test.ts), [read-step.test.ts](../tests/integration/read-step.test.ts) (no key in logs) |
| 9 | Receipts | Information disclosure | A key or a raw response body is stored in a receipt or cache row | Receipts hold the endpoint, the key-free params and the response SHA-256 only; a sentinel key is searched for in every table | [coingecko-adapter.test.ts](../tests/integration/coingecko-adapter.test.ts) (AC 7 sentinel), [price-receipts.test.ts](../tests/integration/price-receipts.test.ts) |
| 10 | Client bundle, CSP | Information disclosure | A key reaches the browser bundle or a CSP `connect-src` | Keys are read only in server adapters; no `.tsx` file names a key env var (M4-04 gate grep); browser RPC goes through `/api/rpc`, CSP owned by M4-01; gitleaks on every PR | [coingecko-adapter.test.ts](../tests/integration/coingecko-adapter.test.ts) (sentinel key), [coingecko/client.ts](../src/adapters/coingecko/client.ts) |
| 11 | Token metadata | Tampering | A symbol carries an RTL override, zero-width characters or a 2 KB string to fake another token or break layout | One sanitiser, `sanitizeTokenText`: NFKC, control/zero-width/bidi characters removed, length capped (symbols 12, names 32), shortened-mint fallback; the mint is the identity | [symbol.test.ts](../src/core/ledger/symbol.test.ts), [symbol.ts](../src/core/ledger/symbol.ts) |
| 12 | Token metadata | Spoofing | A token name carries a phishing URL ("claim at …") | URLs, `www.` hosts and bare domains are stripped; a label is never a link or HTML | [symbol.test.ts](../src/core/ledger/symbol.test.ts), [metadata-surfaces.test.tsx](../tests/security/metadata-surfaces.test.tsx) |
| 13 | Export | Tampering | A symbol like `=cmd\|' /C calc'!A0` runs as a formula when the CSV is opened | The sanitiser drops leading formula characters and quotes; the shared CSV writer prefixes any text cell starting with `= + - @`, tab or CR with `'` | [csv.test.ts](../src/core/exports/csv.test.ts), [metadata-surfaces.test.tsx](../tests/security/metadata-surfaces.test.tsx) |
| 14 | UI | Tampering | Hostile metadata is rendered as markup | React escapes text; the sanitiser removes angle brackets, quotes and backticks; the fix list renders the sanitised symbol even if handed the raw one | [metadata-surfaces.test.tsx](../tests/security/metadata-surfaces.test.tsx) |
| 15 | Token metadata | Repudiation / tampering | Spam airdrops inflate the wallet's history or prices | `spam`-classified events are excluded from pricing and shown as one collapsed count (`spamExcluded`) | [spam-by-market.test.ts](../tests/unit/pricing/spam-by-market.test.ts), [fix-list.spec.ts](../tests/e2e/fix-list.spec.ts) |
| 16 | Koinly file | Denial of service | A huge or malformed file freezes the tab | Web Worker refuses a file over 30 MiB before reading it, more than 100,000 rows, and a matched-rows payload over the row cap or off the row schema | [payload-and-ids.test.ts](../tests/security/payload-and-ids.test.ts), [koinly-worker.test.ts](../src/app/scan/[id]/_components/koinly/koinly-worker.test.ts) |
| 17 | Koinly file | Information disclosure | The user's tax export leaves their machine | Parsed and matched in the browser; no endpoint accepts Koinly rows, so there is nothing to upload to | [koinly-worker-core.ts](../src/app/scan/[id]/_components/koinly/koinly-worker-core.ts), [architecture](architecture.md) |
| 18 | Koinly file | Tampering | A cell in the uploaded CSV carries a formula that is echoed back | Rows with formula cells are skipped (`formula`); the parser never evaluates a cell | [koinly-missing-rates.test.ts](../src/core/exports/koinly-missing-rates.test.ts) |
| 19 | Cron routes | Elevation of privilege | Anyone calls the retention or internal routes | `Authorization: Bearer $CRON_SECRET`, compared on fixed-length digests; a missing, empty, wrong or non-bearer header gets 401 and nothing runs | [retention.test.ts](../tests/security/retention.test.ts), [auth.ts](../src/app/api/internal/auth.ts) |
| 20 | Stored scans | Information disclosure | Scans (wallet, history) are kept forever | Daily retention cron deletes scans past `expires_at` (30 days) with their events, legs, price assignments, market requests, dead records and the receipts only they cite, including the wallet's own wallet-trades receipts | [retention.test.ts](../tests/security/retention.test.ts), [retention.ts](../src/adapters/db/retention.ts) |
| 21 | Stored scans | Tampering | Retention breaks a live scan or a shared cache | One statement per batch (atomic on neon-http); receipts still cited by a live row or a cache row are kept; `ohlc_cache`, `trade_price_cache`, `fx_hourly` and `rate_buckets` are never touched | [retention.test.ts](../tests/security/retention.test.ts) |
| 22 | Cleanup sign | Tampering / elevation | The page builds a transaction that burns or drains tokens | Closes zero-balance accounts only, from an instruction allowlist; never burn; only the user signs, in their wallet; agents never sign on mainnet | [ADR 0008](adr/0008-close-empty-accounts.md); tests land with M4-02 / M4-03 |
| 23 | `/api/rpc` | Denial of service / elevation | The browser RPC path is used as a free relay for any method | Method allowlist (`getLatestBlockhash`, `getMultipleAccounts`, `getSignatureStatuses`, `simulateTransaction`) and limits | [ADR 0009](adr/0009-security-model.md); route and tests land with M4-01 |
| 24 | Supply chain | Tampering | A dependency with a known high or critical advisory ships | `pnpm audit --prod --audit-level=high` in CI (job `audit`, next to gitleaks); a finding is fixed by upgrade or pnpm override, or listed on the issue | [ci.yml](../.github/workflows/ci.yml) (job `audit`), [package.json](../package.json) (`pnpm.overrides`: zod 4.6.7 for `@vercel/cli-auth`, GHSA-mrhx-c7xc-m3w5) |
| 25 | Browser (CSP) | Tampering / elevation | Injected HTML runs script in the page | `Content-Security-Policy` from [csp.ts](../src/core/security/csp.ts): `/scan/**` (rendered per request) uses a nonce with `'strict-dynamic'`; `default-src`, `connect-src` and `base-uri` are `'self'`, `object-src` and `frame-ancestors` `'none'` on every route. **Accepted limitation:** static, prerendered pages (the landing) have no request to carry a nonce, so their `script-src` allows `'unsafe-inline'` (Next.js guidance for static pages); they render no user or token data, so there is no known injection point (BL-01 7506264331). Styles allow `'unsafe-inline'` everywhere (React style attributes) | [csp.spec.ts](../tests/e2e/csp.spec.ts) (0 violations under the production policy), [csp.ts](../src/core/security/csp.ts) |

## Retention job

- Route: `GET /api/cron/retention`, scheduled daily at 03:00 UTC in `vercel.json` (`0 3 * * *`).
- Auth: `Authorization: Bearer $CRON_SECRET`, which Vercel sends on cron calls. Anything else gets 401.
- Work: batches of 50 scans, one SQL statement each, at most 40 batches per run (2,000 scans); the next day's run
  picks up any rest. `FOR UPDATE SKIP LOCKED` keeps two overlapping runs from working on the same scans.
- Deletes: `scans` past `expires_at` and, with them, `events`, `legs`, `price_assignments`, `scan_market_requests`,
  `dead_records`, and each `receipts` row cited only by those rows (assignment column or receipt detail, dead-record
  receipt lists, market-request results), plus the wallet's `/onchain/networks/solana/wallets/<wallet>/trades`
  receipts once no live scan of that wallet is left.
- Never deletes the demo scan (M4-05): `retention_exempt` scans are skipped whatever their `expires_at`, and the
  demo's `expires_at` is 9999-12-31 as well.
- Keeps: `ohlc_cache`, `ohlc_cache_windows`, `trade_price_cache`, `fx_hourly`, `rate_buckets`, `app_meta`, and every
  receipt a surviving row cites.
- Logs and returns counts only: scans, events, legs, price assignments, market requests, dead records, receipts,
  batches. Never an id or a wallet.
- Known limit: a receipt written by a page that priced nothing and cited by no row (other than wallet-trade receipts)
  stays. It holds an endpoint, key-free params and a hash, no wallet (BL-01 7461637681).

## Key handling

- `COINGECKO_API_KEY` and `HELIUS_API_KEY` are read only in `src/adapters` on the server. No `.tsx` file names
  either (gate: `grep -rnE "COINGECKO_API_KEY|HELIUS_API_KEY" src --include='*.tsx'` prints nothing).
- Receipts and caches never contain the key or a raw response body (row 9). Logs redact it (row 8).
- gitleaks scans every PR's commits and main's history in CI; `scripts/landing-checks.sh` runs a secret-shape scan
  before any other check.

## Not covered here

- `/api/rpc` and the CSP: M4-01. Credit alerts, the 24 h wallet cache and the demo wallet: M4-05. Their tests land
  with those tickets and are added to this table then.
- BotID's real classification on Vercel (not the development verdict) is verified on a deployment, not in tests
  (BL-01 7442929943).
