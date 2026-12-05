---
title: "M5-01 · User feedback: 3–5 traders run their wallets (owner-run; worker drafts)"
milestone: "M5 · Submission"
labels: ["owner"]
blocked_by: ["M4-GATE"]
estimate: "2h"
resources: []
needs: ["P-10", "P-21", "P-23"]
---

## Context

**Usefulness** is the first rubric criterion, and the consumer lens asks whether someone new to
crypto can use it without help. Only real traders running their own wallets can show that. This
ticket also produces the owner-run Koinly import check, which the "imports with 0 errors" claim
depends on (PROJECT.md §2 success metrics). Claims discipline: the README states only what was
measured here.

## Scope

**Worker (drafts only, into gitignored `docs/outreach/`):**
- `docs/outreach/feedback-invite.md`: a short message for the builders' Telegram, the owner's X, and
  2–3 Solana trader communities. Plain language; the live URL; what we ask (paste your wallet, try
  one export, 5 questions); privacy note (wallets are public data; we store no names).
- `docs/outreach/feedback-questions.md`: 5 questions.
  1. Did your tax tool show missing/$0 prices?
  2. How many of them did Unpriced price?
  3. Was any price wrong? (tx link)
  4. Could you follow the export steps without help?
  5. Would you use this at filing time?
- `docs/outreach/koinly-import-check.md`: the owner's step list for importing one M3-03 Custom
  Prices file into Koinly and recording errors (screenshot without account details).
- A results template.

**Owner:**
- Sends the invites; collects 3–5 responses (with consent to quote anonymously).
- Runs the Koinly import check.

**Worker, after responses:**
- Writes the anonymised summary to `docs/evidence/user-feedback.md`: per tester the country, tax tool,
  wallet size band, unpriced before/after count, quotes (with consent), and problems found. No wallet
  addresses or handles unless the tester agreed.
- Each problem found becomes a BL-01 entry or a fix PR on the owning area.

## Out of scope

- Writing the README claims: M5-02 (it cites this file).
- Fixing large issues found: BL-01, decided by the owner. Nothing is cut.

## Acceptance Criteria

- [ ] The three draft files exist in `docs/outreach/`, which is not tracked (`git check-ignore docs/outreach/feedback-invite.md` succeeds)
- [ ] `docs/evidence/user-feedback.md` has ≥ 3 tester sections with before/after unpriced counts read from real scans (scan ids kept privately on the issue, not in the file)
- [ ] The Koinly import result (errors count; screenshot without account details) is recorded in `docs/evidence/user-feedback.md`
- [ ] No wallet address or personal handle appears in the evidence file without recorded consent (check below)
- [ ] Every problem raised has a BL-01 entry or a linked PR

## Deliverables

- `docs/outreach/feedback-invite.md`, `feedback-questions.md`, `koinly-import-check.md` (gitignored drafts)
- `docs/evidence/user-feedback.md`

## Validation Gate

```bash
set -euo pipefail
git check-ignore -q docs/outreach/feedback-invite.md
test -f docs/outreach/feedback-questions.md && test -f docs/outreach/koinly-import-check.md
[ "$(grep -c '^## Tester' docs/evidence/user-feedback.md)" -ge 3 ]
grep -qi "koinly import" docs/evidence/user-feedback.md
# no base58 Solana address (32-44 chars) unless marked as consented
! grep -nE '\b[1-9A-HJ-NP-Za-km-z]{32,44}\b' docs/evidence/user-feedback.md | grep -v 'consent: yes' || exit 1
```

## Handoff

- **M5-02** quotes the measured results and the Koinly import result (the "0 errors" claim only if measured).
- **M5-03** may use a tester quote in the pain scene (with consent).
- **M5-CLEANUP** keeps `docs/evidence/user-feedback.md` tracked.
