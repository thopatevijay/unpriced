# PROJECT: Unpriced

Paste a Solana wallet. Every trade your tax tool can't price gets an exact, sourced price in your currency, and every token that died gets a factual record of when its market ended.

Source research: `docs/research/RESEARCH.md` (gitignored; §9 holds the locked dossier).

## 1. Hard facts
| Item | Fact | Source |
|---|---|---|
| Event | "Long Tail: a Coingecko API Hackathon on Solana", Superteam Earn | https://superteam.fun/earn/hackathon/long-tail |
| Organiser | Coingecko (Gecko Labs Pte. Ltd.) + Superteam USA | Earn sponsor record |
| Track | **Consumer Apps** (one project, one track) | track page |
| Dates (UTC) | Build from 1 Dec · **free Analyst key form closes 12 Dec 23:59** · **submission closes 15 Dec 23:59** · results 22 Dec 12:00 | listing JSON |
| Prizes (Consumer) | 1st $3,000 · 2nd $2,000 · 3rd $1,250 USDC, each + 1-yr Lite plan; 4th–5th Analyst plan (no cash) | track page |
| Rubric (no weights) | Usefulness · Coingecko data at work · Execution ("a judge can run it from the README") · Solana integration · Design and demo. Lens: "could someone new to crypto use it without help?" | track page |
| Submission | Public GitHub repo · video ≤3 min (YouTube/Loom/X) · live app link · name + one-line pitch · "What role does Coingecko API play" · "How does your project use Solana?" · X handles | Earn form |
| README must have | Setup + `.env.example` · "How Coingecko API is used" · "How Solana is used" · 2–4 screenshots/GIFs · "Data by CoinGecko API" attribution wherever data is shown | track page |
| Disqualifiers | No working build · Coingecko only mentioned · kit recipe/template reskin · **leaked API keys** · fabricated results · one project in several tracks · work not built from 1 Dec | track page |
| Key terms | Analyst key is for our own project: never share, publish or use it to resell Coingecko data. Access ends 31 Dec 2026 | track page |
| Help | Builders Telegram https://t.me/+uEoXo_kXpe84NjM9 · support@coingecko.com | landing FAQ |

Open organiser questions are tracked in M0-01.

## 2. Product
**Pain**
| Who | Pain (quoted) | Source |
|---|---|---|
| Solana memecoin/DEX traders using Koinly | "show a lot of 'Missing market price' errors … the manual workaround is not feasible for me" | [Koinly feedback, 2026-05-21](https://feedback.koinly.io/bug-reports-public/p/solana-api-some-trades-with-fee-refunds-other-fees-are-not-merged-memecoins) |
| Same | "over 30 pages of errors that require manual correction" | [Koinly feedback, 2025-03-26](https://feedback.koinly.io/feature-requests/p/koinly-significant-data-inaccuracies-time-spent-fixing-exceeds-tax-prep-benefit) |
| CoinTracker users | unsupported assets: "it assumes $0 in proceeds at disposal" | [CoinTracker support](https://support.cointracker.com/hc/en-us/articles/19701527932177) |
| Everyone with a pre-listing token | "If the token was only added to CG 30 days ago, Koinly won't be able to import the prices any earlier than this as the data isn't available" | [Koinly staff, forum](https://discuss.koinly.io/t/solana-token-pricing-questions/21014) |
| Holders of dead tokens | Must show tokens they still own became "worthless or of 'negligible value' while owned" (HMRC CRYPTO22500) | [HMRC manual, CRYPTO22500](https://www.gov.uk/hmrc-internal-manuals/cryptoassets-manual/crypto22500) |

Scale: 68.67% of ~18.67M pump.fun tokens had their last bonding-curve trade on launch day ([CoinGecko research](https://www.coingecko.com/research/publications/average-lifespan-of-pumpfun-tokens)). Link checks: `docs/evidence/m2-gate/links.md`.

**Users**
- Self-custody Solana traders with a tax tool full of errors (UK, DE, IN, BR, NG, US, ID).
- Casual holders with no tax tool (the default plain-report path).
- Later: crypto accountants.

**Journey**
1. Paste or connect a wallet. Optionally drop in Koinly's "Missing rates" export, which is parsed in the browser.
2. Scan, with live progress.
3. The fix list: every event without a reliable price, with its evidence tier.
4. The receipt drawer: the user's transaction, the CoinGecko record and the public page links.
5. Dead tokens: facts-only records, printable.
6. Exports: Koinly Custom Prices (guided), Awaken/KoinX CSV, CoinTracker checklist, generic CSV/JSON.
7. Close empty token accounts: simulate, then sign in the wallet; rent is reclaimed.

**Demo storyboard (≤ 3:00)**

| Time | Scene |
|---|---|
| 0:00–0:25 | Pain: the Koinly quote, a tax tool's error list for a Solana wallet, CoinTracker's "$0" line |
| 0:25–0:45 | Why: 68.67% of pump.fun tokens die on launch day; tools price listings, and these were never listed |
| 0:45–1:30 | Paste a wallet → scan → fix list. Open a receipt: tx → "1.2M tokens for 0.48 SOL" → SOL at that second → value, tier "own fill", the matching CoinGecko trade |
| 1:30–1:55 | Switch the currency to INR, then BRL (instant); an airdrop priced by candle; a token→token swap as `implied_fill` |
| 1:55–2:25 | A dead-token record (last trade, liquidity to ~0); no tax claim. Close 14 empty accounts: simulate → wallet signs → rent reclaimed |
| 2:25–2:50 | Export Koinly Custom Prices; before/after unpriced count |
| 2:50–3:00 | Roadmap line + "Data by CoinGecko API" |

**Success metrics**
- Unpriced-event coverage ≥ 90% on the ground-truth wallet set.
- Own-fill ratio exact against on-chain amounts, and the USD reference within a published bound of the CoinGecko trade (≥ 200 swaps).
- A Custom Prices file imports into Koinly with 0 errors.
- p95 scan ≤ 3 min (≤ 2k transactions).
- 3–5 real traders' feedback.

**Pillars**

| Pillar | Pain it answers | Rubric |
|---|---|---|
| History reader | correct, complete ledger | Execution, Solana |
| Pricing engine with evidence tiers | missing/$0 prices | Usefulness, Data |
| Dead-market records | unclaimed losses | Usefulness, Data |
| Exports into existing tools | hours of manual entry | Usefulness, Design |
| Wallet cleanup | rent locked in empty accounts | Solana |

## 3. Architecture
See [docs/architecture.md](docs/architecture.md) and [docs/adr/](docs/adr/).

## 4. Tech stack (versions verified 2026-12-05 via `npm view`)
| Package | Version | Why |
|---|---|---|
| next | 16.5.0 | App Router, route handlers, Vercel-native |
| react | 19.3.1 | UI |
| workflow (Vercel Workflow) | 5.9.0 | durable scan steps (ADR 0002) |
| @neondatabase/serverless | 1.2.2 | HTTP driver for Neon |
| drizzle-orm / drizzle-kit | 0.45.4 / 0.31.11 | typed SQL, migrations |
| @coingecko/coingecko-typescript | 9.1.0 | official SDK (onchain + wallet endpoints) |
| @solana/kit / @solana/react | 8.6.0 | Solana client, Wallet Standard |
| @solana/kit-plugin-wallet | 0.23.0 | wallet connection |
| @solana-program/token / token-2022 | 0.18.0 / 0.20.2 | close / harvest instructions |
| litesvm | 1.6.3 | on-chain tests |
| zod | 4.6.7 | schemas at every boundary |
| @tanstack/react-query | 5.108.4 | polling, cache |
| next-intl | 4.16.3 | i18n |
| pino | 10.4.0 | structured logs |
| @sentry/nextjs | 11.23.0 | error tracking, source maps (manual setup; `withSentryConfig` is imported from `@sentry/nextjs/config` in v11) |
| vitest / playwright | 5.1.2 / 1.65.2 | unit / e2e |
| Node / pnpm | 24.22.1 / 10.29.3 | runtime / package manager (lockfile) |

## 5. Services and spend
| Service | Plan | Cost now | Note |
|---|---|---|---|
| CoinGecko API | Analyst (hackathon) | $0 until 31 Dec | then a paid plan (Analyst $129/mo) unless the prize plan applies |
| Helius RPC | Free (1M credits) | $0 | Developer $49/mo if gTFA is not on Free (M0-03) |
| Vercel | Hobby | $0 | Pro $20/mo for commercial use / more Workflow events |
| Neon | Free | $0 | Launch tier at scale |
| Sentry | Developer (free) | $0 | — |

Full budget: `docs/budget.md` (M0-00).

## 6. Data model
See [docs/architecture.md §5](docs/architecture.md#5-data-model).

## 7. Deliverables → rubric
| Deliverable | Criterion |
|---|---|
| Working hosted app + live wallet scan | Usefulness, Execution |
| ≥ 6 CoinGecko endpoint families with receipts; "How Coingecko API is used" README section | Coingecko data at work |
| README run paths (hosted, `make up`, `pnpm test:e2e`) | Execution |
| RPC ledger, Token-2022 amounts, signed close of empty accounts; "How Solana is used" section | Solana integration |
| Design system + hero specs (`ux-designer`), `ui-reviewer` on every frontend ticket, 3-minute video | Design and demo |
| Ground-truth accuracy report in `docs/evidence/` | "numbers right" / no fabricated results |

UX workflow: `docs/design/` is written first (M1-04). Every `frontend` ticket builds to it and passes `ui-reviewer`.

## 8. Milestones
| Milestone | Due (UTC) | Gate |
|---|---|---|
| M0 · Recon & Bootstrap | 2026-12-06 | prerequisites present, spikes recorded, hello-world in production |
| M1 · Walking Skeleton | 2026-12-07 | paste → scan → raw events, deployed |
| M2 · Core Loop | 2026-12-10 | storyboard scenes 1–4 run for real; accuracy eval green |
| M3 · Records & Exports | 2026-12-12 | records + every export from a real scan |
| M4 · Cleanup & Hardening | 2026-12-14 | close flow on devnet; e2e, load, security baselines |
| M5 · Submission | 2026-12-15 18:00 | clean-clone gate, then submit |

Tickets: `.github/plan/` → GitHub issues.

## 9. What this does not do
- No tax advice, no tax return, and no tax-outcome claims (dead-token records are facts only).
- No per-country tax logic: countries appear as export templates only.
- Solana only at launch.
- Never burns tokens or closes accounts that hold a balance.
- FX is hourly (CoinGecko), not tick-level.
- Wallet history before Dec 2022 may be incomplete (stated per scan).

### 9.1 Data policy
**Real**
- Wallet transactions (Helius) and market data (CoinGecko) are always live in the product path.
- Ground-truth and demo wallets are real public mainnet wallets.

**Synthetic**
- None needed: the product holds no personal data.
- The Koinly export is parsed in the user's browser and never uploaded.

**Tests**
- Tests replay recorded real responses (fixtures from the M0 spikes). There are no mocks and no "demo mode" in the product path.

## 10. Risk register
| Risk | Impact | Mitigation |
|---|---|---|
| Helius gTFA not on Free | history reader blocked | verify in M0-03; budget $49 |
| CoinGecko wallet-trade depth short / bonding-curve fills missing | fewer own_fill receipts | the RPC ledger is the source of truth; own_fill_candle_ref; coverage facts |
| Koinly "missing" rows are mostly token↔token/airdrops | hero story weaker | implied_fill + candle tiers; M0-06 counts a real export |
| Judges lack an Analyst key | Execution score | three run paths (ADR 0011); organiser question |
| API budget abuse in judging week | live demo down | BotID, caps, cached demo wallet, credit alerts |
| Token-2022 historical multipliers | wrong tokenized-stock amounts | M0-05 recon; needs_review fallback |
| Vercel Workflow events / step limits | scans stall | coarse steps; Pro fallback |
| Analyst key arrives late | M0-04+ blocked | owner claims it today |
| 171 h plan vs ~105 owner hours | schedule | parallel workers; owner decides pacing (nothing cut) |

## 11. Future vision
- **Next:** an accountant workspace; tax-tool integrations (a price-provider plug-in); more chains via CoinGecko's 360+ networks; DeFi events (LP, staking); year-end valuation statements.
- **Later:** a "price oracle for the past" API for tax software and auditors, with evidence tiers as a standard; fair-value statements for DAO and startup treasuries.
- **Business:** per-wallet consumer pricing in filing season, accountant seats, and a B2B API that sells into Koinly, CoinTracker and Awaken.

## 12. Conventions
- Branches `feat/<ID>-<slug>` (per `/start`); one PR per ticket; squash merge.
- Conventional commits; **no Claude co-author line in commits**; small, frequent commits.
- Git identity `thopatevijay <thopatevijay@gmail.com>` (set locally).
- pnpm only (lockfile committed).
