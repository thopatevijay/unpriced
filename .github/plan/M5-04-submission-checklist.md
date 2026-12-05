---
title: "M5-04 · Submission checklist + Earn form answers draft"
milestone: "M5 · Submission"
labels: ["docs"]
blocked_by: ["M5-02"]
estimate: "2h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-05", "P-06", "P-10"]
---

## Context

A missed field, a private repo, a dead link or one leaked key ends the entry no matter how good the
product is (PROJECT.md §1 disqualifiers). This ticket drafts every Earn form answer and a checklist
that maps each requirement and disqualifier to a check, so M5-SUBMIT is a calm copy-paste by the
owner. The answers to "What role does Coingecko API play" and "How does your project use Solana?"
feed the **Coingecko data at work** and **Solana integration** scores directly.

## Scope

- `docs/outreach/earn-submission.md` (gitignored), with answers for every Earn form field listed in
  PROJECT.md §1:
  - **Project name:** Unpriced
  - **One-line pitch:** from the README tagline, ≤ 140 characters
  - **Track:** Consumer Apps (one track only)
  - **Public GitHub repo:** the repo URL (public at M5-SUBMIT)
  - **Video (≤ 3 min):** the M5-03 URL
  - **Live app link:** the production URL
  - **"What role does Coingecko API play":** 120–200 words, from README "How CoinGecko API is used":
    the endpoint families, what each powers, receipts, attribution, the measured numbers
  - **"How does your project use Solana?":** 120–200 words, from README "How Solana is used": the
    RPC ledger, Token-2022, the user-signed close of empty accounts with devnet evidence and
    LiteSVM tests
  - **X handles:** a placeholder line for the owner to fill (never guessed)
  - Character limits are checked against the live form on the day; note them in the file.
- The checklist, in the same file, each line with the command or the owner action that proves it:
  - repo builds from a clean clone (M5-GATE)
  - README sections per the track's list
  - `.env.example` present
  - 2–4 screenshots
  - "Data by CoinGecko API" wherever data is shown (README, every data screen, every export)
  - no leaked keys in the tree **or in history** (gitleaks over all commits, plus a CoinGecko-key
    pattern grep)
  - no fabricated results (every README number in `docs/evidence/`)
  - not a kit reskin (a one-line statement plus the commit history)
  - built from 1 Dec (first commit date)
  - one track only
  - video ≤ 3 min and reachable logged out
  - live link works logged out
  - the hosted key question answered (M0-01) or the README states run paths 2/3
  - the key form deadline (12 Dec) was already met
  - submission before 15 Dec 18:00 UTC target (23:59 hard)

## Out of scope

- Submitting the form or making the repo public: M5-SUBMIT (owner).
- Editing the README: M5-02 / M5-03 (this ticket only reports gaps back to them).

## Acceptance Criteria

- [ ] `docs/outreach/earn-submission.md` exists, is gitignored, and has an answer for every field in PROJECT.md §1's Submission row
- [ ] Both long answers are 120–200 words and name only measured numbers present in `docs/evidence/`
- [ ] The one-line pitch is ≤ 140 characters
- [ ] The automated checklist commands below pass; owner-only lines are marked "owner" with what to check
- [ ] The first commit's date is on or after 2026-12-01 (shown on the issue)

## Deliverables

- `docs/outreach/earn-submission.md` (gitignored)

## Validation Gate

```bash
set -euo pipefail
F=docs/outreach/earn-submission.md
git check-ignore -q "$F"
for k in "Project name" "One-line pitch" "Track" "GitHub repo" "Video" "Live app" \
         "What role does Coingecko API play" "How does your project use Solana" "X handles"; do
  grep -q "$k" "$F" || { echo "missing field: $k"; exit 1; }
done
grep -q "Consumer Apps" "$F"
first=$(git log --reverse --format=%cs | head -1); [[ "$first" > "2026-11-30" ]]
gitleaks git --redact --no-banner .
! git log -p --all | grep -qE 'CG-[A-Za-z0-9]{20,}' || exit 1
test -f .env.example
grep -q "Data by CoinGecko API" README.md
```

## Handoff

- **M5-SUBMIT** (owner) copies the answers from this file into the Earn form.
- **M5-GATE** runs the same leak and history checks from a clean clone.
