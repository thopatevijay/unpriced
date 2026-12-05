# Budget

Owner decisions of 2026-12-05 (issue #2, ticket M0-00). Prerequisites live in
`.github/plan/prereqs.json` (`docs/PREREQS.md`). This file never holds a credential value.

## Decisions

| Decision | Value | Prereq |
|---|---|---|
| Approved ceiling | **$69 / month**, spent only when a trigger below fires. Expected spend: **$0** | P-27 |
| Helius Developer ($49/mo) | Buy **only if** M0-03 shows `getTransactionsForAddress` is not callable on Free. Owner note 2026-12-05: full mode works on the Free key (with `maxSupportedTransactionVersion: 1`), so the expected answer is "don't buy" | P-28 |
| Vercel Pro ($20/mo) | Buy **only if** Workflow events reach 80% of Hobby's 50k in the billing cycle (≥ 40k) | P-29 |
| Global daily scan cap | `SCAN_DAILY_CAP = 100` uncached scans/day (cached wallets and the demo wallet don't count) | P-30 |
| Uptime | Hosted app, Sentry alerts and the CoinGecko budget guard stay live through **22 Dec 2026 12:00 UTC** (results) | P-31 |
| Not bought | Neon Launch, Sentry Team, any other RPC, any paid CoinGecko plan before 31 Dec | — |

## Plans and limits

| Service | Plan | Price now | Limit that matters | Source |
|---|---|---|---|---|
| CoinGecko API | Analyst (free hackathon key) | $0 until 31 Dec 2026 | 500k calls/month, 500 RPM | track page; `docs/research/notes/kickoff-cg-api.md` |
| Helius | Free | $0 | 1M credits/month, 10 RPS; gTFA full = 10 credits per 100 tx | `docs/research/notes/kickoff-stack.md` §2 |
| Vercel | Hobby | $0 | 50k Workflow events/month, 300 s per step, non-commercial | same, §3 |
| Neon | Free | $0 | 1 GB storage, 100 CU-hours/month per project, scale-to-zero after 5 min, 10 branches | same, §3 |
| Sentry | Developer | $0 | free-plan event quota (not re-checked at M0-00; usage below is far under any plan quota) | — |

## Assumptions

Every per-scan number here is an **estimate** until measured: calls per scan in M0-04, events per scan in M1-03, wallet sizes in M0-03. Update this file when they land.

| # | Assumption | Value | Measured in |
|---|---|---|---|
| A1 | CoinGecko calls per uncached median scan | **170** (measured: 110 for a 330-tx wallet, 61 for a 180-tx wallet, scaled to the 500-tx median; docs/evidence/coingecko-live.md). Was 150 | M0-04 (measured) |
| A2 | Helius credits per scan, averaged over wallet sizes | 150 (500 tx ≈ 80; 5k tx ≈ 570; 20k tx ≈ 2,220: measured formula, docs/evidence/helius-gtfa.md §5; live M1-03 scans: 104 tx = 50, 238 tx = 60, 494 tx = 80, 8,622 tx = 980). The size mix is heavier than assumed (§7), so the average may exceed 150; `SCAN_MAX_TRANSACTIONS` caps one scan at ≈ 2,230 | M0-03, M1-03 (formula and per-scan cost measured; real size mix needs launch traffic) |
| A3 | Workflow events per scan | **23** budgeted, the 10-step ceiling (3 run events + 2 per step). **Measured: 9** for every live scan (3 steps: read, price, record; Local World event log, M1-03, 5 real wallets of 104 to 8,622 tx), plus 2 per retried step. Was 35. Vercel's billed count is unverified until the owner checks Vercel → Usage | M1-03 (measured locally) |
| A4 | Live scans during development (5–15 Dec, 11 days) | 40/day ≈ 440 (tests replay fixtures and make no live calls) | — |
| A5 | One-off spikes and fixture recording (M0-03/04/05, M2-08) | CoinGecko 20k calls, Helius 50k credits (M0-03 used ~5.8k; M0-04 used 427 CoinGecko credits + 3 Helius) | M0-03, M0-04 |
| A6 | Judging window (15 Dec 23:59 → 22 Dec 12:00, 7 days): expected | 50 uncached scans/day (architecture launch load) = 350 | M4-08 metrics |
| A7 | Judging window: worst case | the cap, 100/day = 700 uncached scans | — |
| A8 | Cache hit rate during judging (worst case) | 20% for CoinGecko (repeat mints, FX hours) | M4-05 |
| A9 | Neon active compute | 0.25 CU; development ~10 h/day; judging worst case 24 h/day | Neon console |
| A10 | Daily crons (retention, demo warm, SLO check) | ~3 runs/day × ~3 events | M4-04/05/08 |
| A11 | The Vercel billing cycle lines up with December | not verified; check Vercel → Usage for the real cycle dates | owner |

## Usage and cost

| Resource | Development (A4 + A5) | Judging expected (A6) | Judging worst (A7) | December worst total | % of limit |
|---|---|---|---|---|---|
| CoinGecko calls | 440 × 170 + 20k ≈ **95k** | 350 × 170 ≈ **60k** | 700 × 170 × 0.8 + 1k `/key` ≈ **96k** | ≈ **191k** | 38% of 500k |
| Helius credits | 440 × 150 + 50k ≈ **116k** | 350 × 150 ≈ **53k** | 700 × 150 ≈ **105k** | ≈ **221k** | 22% of 1M |
| Workflow events | 440 × 23 + 0.6k ≈ **10.7k** | 350 × 23 + 0.2k ≈ **8.3k** | 700 × 23 + 0.2k ≈ **16.3k** | ≈ **27.0k** (≈ 11k at the measured 9/scan) | **54% of 50k** (Pro trigger at 80%) |
| Neon CU-hours | 11 × 10 h × 0.25 ≈ **28** | ≈ **21** (12 h/day) | 7 × 24 h × 0.25 ≈ **42** | ≈ **70** | 70% of 100 |
| Sentry events | < 300 | < 200 | < 500 | < 1k | well under quota |
| **Dollars** | **$0** | **$0** | **$0–20** (Vercel Pro if events pass 40k) | **$0 expected, $69 max** | ceiling $69 |

**Totals.** Development: **$0**. Judging window: **$0 expected; $20 worst case** (Vercel Pro, now unlikely: at the
10-step ceiling for every scan and the cap hit every judging day, Workflow events reach 54% of Hobby, M1-03). Helius $49 only if gTFA is blocked on Free. The worst-case
December spend is **$69**, equal to the approved ceiling.

The tightest limit is now **Neon CU-hours** (70%), then **Vercel Workflow events** (54% worst case since M1-03
measured 9 events per scan, budgeted at the 23-event step ceiling; it was 81% at the 35-event estimate). CoinGecko and
Helius stay below 40%.

## After 31 Dec 2026

The free Analyst key ends on 31 Dec 2026. To keep the app running afterwards you need a paid
CoinGecko plan (**Analyst $129/month**), unless a prize plan applies (Consumer 1st–3rd: one-year Lite
plan; 4th–5th: Analyst plan). Helius, Vercel, Neon and Sentry stay on $0. The owner decides after
results on 22 Dec. Until then nothing here is bought.

## Guards that enforce this

| Guard | Protects | Ticket |
|---|---|---|
| Per-scan CoinGecko call cap `SCAN_MAX_CG_CALLS` and circuit breaker | CoinGecko calls per scan | M2-02 (verified M4-04) |
| Per-scan transaction cap `SCAN_MAX_TRANSACTIONS` + pre-flight count before any CoinGecko call | Helius credits, oversized wallets | M1-03 |
| Shared Postgres token buckets (CoinGecko 450 RPM, Helius 9 RPS) | rate limits across workers and scans | M1-03, M2-02 |
| Ledger-driven CoinGecko windows (≤ 30 days, only windows with events) + normalised cache | CoinGecko calls | M2-06 |
| Global daily scan cap `SCAN_DAILY_CAP = 100` → 503 `daily_cap` | Workflow events, CoinGecko, Helius | M4-05 |
| 24 h per-wallet result cache; the demo wallet served from cache (zero live CoinGecko calls) | repeat judge scans | M4-05 |
| Credit alerts at 50% and 80% via `GET /key` → Sentry message → owner email | CoinGecko monthly calls | M4-05, M4-08 |
| Per-IP limit + BotID on `POST /api/scans` | scripted abuse | M1-02 |
| Workflow events check: owner looks at Vercel → Usage at each milestone gate; ≥ 40k triggers the Pro decision (P-29) | Vercel Hobby events | owner, at each `/gate` |
