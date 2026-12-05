Platform: TypeScript web app (Next.js 16 on Vercel) using Solana as a data source and for user-signed token-account closes. It has NO custom on-chain program (Solana module applied: client side only).

# Unpriced

Paste a Solana wallet. Every trade a tax tool can't price gets an exact, sourced price in the user's currency, and dead tokens get a facts-only record. Built for the CoinGecko × Superteam "Long Tail" hackathon (Consumer Apps track). Submission closes **2026-12-15 23:59 UTC**.

## Read first
- `PROJECT.md`: facts, product, stack, milestones, risks (the spec)
- `docs/architecture.md` + `docs/adr/`: system design and decisions (public)
- `docs/engineering-standards.md`: every ticket is built to it
- `WORKFLOW.md`: how work flows; `.github/plan/`: the tickets
- `docs/design/`: the design system and screen specs (UI tickets build to it)

## Workflow commands
`/status` · `/start <ID>` · `/start-milestone <n>` (run `python3 scripts/waves.py <n>` first) · `/gate <n>` · `/backlog`

## Stack
Next.js 16.5 · React 19.3 · Vercel Workflow 5.9 · Neon Postgres + Drizzle 0.45 · @coingecko/coingecko-typescript 9.1 · @solana/kit 8.6 + Wallet Standard · @solana-program/token(-2022) · zod 4 · TanStack Query 5 · next-intl 4 · pino 10 · vitest 5 · Playwright 1.65 · LiteSVM 1.6 · pnpm 10 · Node 24.

## Hackathon rules that disqualify
- A leaked API key anywhere (code, logs, issues, screenshots, receipts, CSP, client bundle)
- Fabricated results: every number must trace to a CoinGecko or Solana source
- CoinGecko only "mentioned": the data must drive the product
- A Builder Kit recipe or template with a new skin
- Entering this project in more than one track
- No "Data by CoinGecko API" attribution where data is shown

## Domain rules that are easy to get wrong
- Amounts are raw u64 strings plus decimals; never floats until display.
- Own fill excludes fee, tip, rent and platform-fee legs. wSOL intermediates are netted.
- Every PriceAssignment except `needs_review` has a receipt. Receipts never contain the API key or a raw response body.
- `inactive_source` is used only for events after `last_trade_timestamp`.
- Prices are stored in USD; fiat is applied at read time from `fx_hourly` (label: "FX: hourly, CoinGecko").
- Dead-token records state facts only. Never write tax advice or tax-outcome claims.
- Token metadata (names, symbols, URIs) is attacker-controlled: identify by mint, sanitise symbols, guard CSV formula injection.
- Cleanup closes ZERO-balance accounts only, from the instruction allowlist (ADR 0008). Never burn.
- Helius `getTransactionsForAddress` full mode needs `maxSupportedTransactionVersion: 1` (v1 transactions exist on mainnet); verified on the Free key 2026-12-05.
- CoinGecko wallet/trades endpoints take windows of at most 30 days; query only windows that contain ledger events.

## Architecture rules
- `src/core` imports no framework, SDK or I/O (ESLint boundary). Vendors sit behind adapters in `src/adapters`.
- No slow work inside a request; scans run in Vercel Workflow steps (≤ 10 per scan, checkpointed).
- Every outbound call has a timeout, backoff with jitter, and goes through the shared token bucket.
- Validate input at every trust boundary with zod; enforce authorization and limits server-side.
- A new architectural decision gets an ADR before the code that depends on it.

## Data policy
Live data only in the product path: Helius for wallet history, CoinGecko for market data. Tests replay recorded real responses (fixtures from the M0 spikes). No mocks and no "demo mode" in the product. Ground-truth and demo wallets are real public wallets. No personal data is stored. Koinly exports are parsed in the browser and never uploaded.

## UI/UX
Build to `docs/design/`. Every `frontend` ticket passes `ui-reviewer` (never the builder). Plain language for people new to crypto; WCAG 2.2 AA; every screen has empty, loading and error states.

## Claims discipline
State only what was measured. Accuracy numbers come from the ground-truth eval (`docs/evidence/`). Coverage gaps are shown to users, never hidden.

## Standing approvals
Decided by the owner on 2026-12-05 (M0-00, issue #2). Allow rules are in `.claude/settings.json`. Anything not on this list: ask.
1. Merge a PR whose CI is green and whose review passed (`gh pr merge --squash`)
2. Vercel preview deploys (one per PR)
3. Production deploy of `main`, one at a time (resource `DEPLOY`)
4. Drizzle migrations on Neon **dev branches**. Production migrations run only in the production deploy pipeline, never by hand
5. Devnet transactions with test keypairs (M4-03 proof), keypairs outside the repo
- **Mainnet signing or sending by any agent: never.** Only users sign, in their own wallet. Denied in `.claude/settings.json`.

Budget: ceiling $69/month, spent only on trigger (Helius Developer $49 if gTFA is blocked on Free; Vercel Pro $20 if Workflow events ≥ 40k). `SCAN_DAILY_CAP = 100`. App live through 22 Dec 12:00 UTC. See `docs/budget.md`.

## .env STRICT RULE
Never read, print, cat, grep or echo `.env` or any secret value. Check presence only with `scripts/check-prereqs.py`. Secrets never go in tickets, issues, commits, logs or chat.

## Sandbox
`gh` runs outside the sandbox (`dangerouslyDisableSandbox: true`), as do writes under `.claude/`. Temp files go under `$TMPDIR`.

## Hot files (coordinate, small diffs)
`src/core/pricing/*`, `src/db/schema.ts`, `src/adapters/coingecko/*`, `scripts/landing-checks.sh`, `.github/workflows/ci.yml`

## Build in public
After each milestone gate, the next milestone's X post ticket (M1-06, M2-10, M3-07, M4-09, M5-05; launch post in M5-SUBMIT) drafts a post into gitignored `docs/outreach/x/`. The owner posts from their own account, tagging @coingecko_api and @superteam. Measured numbers only, "Data by CoinGecko API" where data is shown, and never a key, dashboard or private wallet in media.

## Never
- Sign or send a mainnet transaction with any key (only users sign, in their wallet)
- Add a Claude co-author line to commits
- Rewrite git history
- Make the repo public (the owner does, at M5-SUBMIT)
- Untrack workflow files before M5-CLEANUP
- Mix package managers (pnpm only)
