---
title: "M5-02 · README for judges (Problem…How to run; CG + Solana sections; screenshots)"
milestone: "M5 · Submission"
labels: ["docs"]
blocked_by: ["M4-GATE"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10"]
---

## Context

The README is where judges score **Execution** ("a judge can run it from the README"), read
"How Coingecko API is used" for **Coingecko data at work** and "How Solana is used" for **Solana
integration**. The track requires specific sections (PROJECT.md §1 "README must have"). Every number
must trace to measured evidence: fabricated results disqualify.

## Scope

Fill **every placeholder** in `README.md`: each `*(Filled by M5-02 …)*` and `*(M5-02)*`. The video
line `*(M5-03)*` is filled by M5-03. Sections, in order:

- **Problem**
  - the pain quotes from PROJECT.md §2 with their sources (Koinly feedback, CoinTracker "$0",
    the Koinly staff "30 days" quote, HMRC CRYPTO22500)
  - the 68.67% pump.fun statistic with its CoinGecko research link
  - one screenshot of a tax tool's missing-price list, with no account details
- **Solution**: the user journey in plain words; the evidence tiers table (`own_fill`,
  `own_fill_candle_ref`, `implied_fill`, `same_block`, `candle`, `inactive_source`, `needs_review`);
  the dead rule in one sentence; "facts only, not tax advice".
- **Why now**:
  - CoinGecko inactive-token pricing (`include_inactive_source`, Dec 2025)
  - Solana wallet trades and transfers on CoinGecko (Dec 2026)
  - 2026 reporting rules
  - each with a link
- **Architecture**:
  - the existing diagram
  - links to `docs/architecture.md`, `docs/adr/` and `docs/security.md`
  - three lines on the key decisions (pure core; durable scan steps; USD stored, fiat at read time)
- **How CoinGecko API is used** (track requirement):
  - a table of **≥ 6 endpoint families**: wallet trades, wallet transfers, pool trades (range), pool
    OHLCV, token data / `last_trade_timestamp` with inactive sources, token pools, token info,
    `market_chart/range` hourly FX, `/key`
  - for each: what it powers in the product, and an example receipt (path + params, never a key)
  - the call budget per median scan (measured in M0-04 / the load test)
  - "Data by CoinGecko API"
- **How Solana is used** (track requirement):
  - the RPC ledger (Helius `getTransactionsForAddress`)
  - `history_coverage`
  - Token-2022 scaled amounts (per M0-05 / M2-09)
  - the user-signed close of empty accounts (ADR 0008), linking `docs/evidence/devnet-close.md`
  - the LiteSVM tests (`pnpm test:chain`)
- **Demo**:
  - the live app URL (production)
  - 2–4 screenshots/GIFs in `docs/screenshots/` (fix list, receipt drawer, dead-token record, Koinly
    guided export), from real scans, with no key or personal data visible
  - the video line is left for M5-03
- **Accuracy and evidence**: measured numbers only, from `docs/evidence/`:
  - the ground-truth eval (unpriced coverage, own-fill exactness, USD-reference bound)
  - the load test p95
  - user feedback (M5-01), including the Koinly import result
  - The "0 errors" claim appears only if M5-01 measured it. Awaken is named only if a test wallet
    confirmed the pain.
- **Future vision**: from PROJECT.md §11 (Next / Later / Business), written in full in the README;
  the link to `PROJECT.md` is removed because M5-CLEANUP untracks it.
- **How to run** (ADR 0011):
  1. the hosted app
  2. `git clone` → `pnpm install --frozen-lockfile` → copy `.env.example` to `.env` → own keys →
     `make up`, with each env var explained by name only
  3. `pnpm test:e2e`, which replays recorded real responses with no keys
  - Prerequisites with versions (Node 24, pnpm 10, Docker).
- **What's new since 1 Dec 2026** (keep), **Licence** (keep).
- Plain language throughout; jargon explained on first use; no tax advice.

## Out of scope

- The video and its README link: M5-03.
- The Earn form answers: M5-04 (it reuses these sections).
- Untracking internal files: M5-CLEANUP.

## Acceptance Criteria

- [ ] No `Filled by` or `(M5-02)` placeholder remains (check below); only the `(M5-03)` video placeholder may remain
- [ ] Headings present: Problem, Solution, Why now, Architecture, How CoinGecko API is used, How Solana is used, Demo, Future vision, How to run, What's new since 1 Dec 2026, Licence
- [ ] The CoinGecko table lists ≥ 6 endpoint families, each with a receipt example containing no key
- [ ] 2–4 images in `docs/screenshots/` are referenced and exist; each was checked for keys and personal data
- [ ] Every number in the README appears in a `docs/evidence/` file (the list of numbers and their sources is posted on the issue)
- [ ] Every relative link resolves, and no link points to an untracked-at-cleanup path (`PROJECT.md`, `WORKFLOW.md`, `CLAUDE.md`, `.github/plan/`, `docs/research/`, `docs/outreach/`)
- [ ] Run path 2 was followed verbatim on a fresh clone by someone other than the writer (a worker in a new worktree) and worked; path 3 was run keyless
- [ ] "Data by CoinGecko API" appears in the README

## Deliverables

- `README.md`
- `docs/screenshots/*.png` (2–4)

## Validation Gate

```bash
set -euo pipefail
! grep -nE 'Filled by|\(M5-02\)' README.md || exit 1
for h in "Problem" "Solution" "Why now" "Architecture" "How CoinGecko API is used" "How Solana is used" \
         "Demo" "Future vision" "How to run" "What's new since 1 Dec 2026" "Licence"; do
  grep -q "^## $h" README.md || { echo "missing section: $h"; exit 1; }
done
grep -q "Data by CoinGecko API" README.md
n=$(grep -oE 'docs/screenshots/[^) ]+' README.md | sort -u | tee "$TMPDIR/shots.txt" | wc -l | tr -d ' ')
[ "$n" -ge 2 ] && [ "$n" -le 4 ]
while read -r s; do test -f "$s"; done < "$TMPDIR/shots.txt"
# relative links resolve and avoid internal paths
grep -oE '\]\([^)#]+' README.md | sed 's/^](//' | grep -vE '^(https?:|mailto:)' | sort -u | while read -r l; do
  test -e "$l" || { echo "broken link: $l"; exit 1; }
  echo "$l" | grep -qE '^(PROJECT|WORKFLOW|CLAUDE)\.md$|^\.github/plan|^docs/(research|outreach|recon)/' && { echo "internal link: $l"; exit 1; } || true
done
grep -A40 '^## How CoinGecko API is used' README.md | grep -cE '^\| *`?/' | awk '$1<6{print "fewer than 6 endpoint rows"; exit 1}'
```

## Handoff

- **M5-03** adds the video link to the Demo section.
- **M5-04** reuses the CoinGecko and Solana sections for the Earn answers.
- **M5-CLEANUP** relies on the README having no citations of untracked files.
