---
title: "M1-06 · Build in public on X: Kickoff: the problem and what we're building"
milestone: "M1 · Walking Skeleton"
labels: ["owner", "docs"]
blocked_by: ["M0-GATE"]
estimate: "0.5h"
resources: []
needs: ["P-10", "P-22"]
---

## Context
CoinGecko asked registered builders to "share your progress on X and tag @coingecko_api and @superteam". Posting at each milestone builds visibility with the people who judge (CoinGecko API team, Superteam), and shows the work was built from 1 Dec onwards (the prior-work rule). It supports the Design and demo and Usefulness criteria, through early reactions and user feedback.

This ticket follows the gate of the previous milestone (M0-GATE) so it never holds a build ticket. A worker drafts; **the owner posts** from their own X account.

## Scope
- Draft one post (or a short thread of ≤ 4 posts) into `docs/outreach/x/M1-06-kickoff.md` (gitignored), covering: The problem (tax tools show 'Missing market price' / $0 for Solana long-tail tokens; CoinGecko's own stat that 68.67% of pump.fun tokens die on launch day), what Unpriced will do, and one concrete recon finding from M0 (e.g. how far back wallet history goes, or one recorded own-fill matching CoinGecko's trade record).
- Tag **@coingecko_api** and **@superteam**; add the "Data by CoinGecko API" credit when data is shown; link the repo only once it is public (M5-SUBMIT); otherwise link nothing or the live app.
- Prepare the media: a screenshot of a recorded spike output (redacted of keys) or a simple diagram. Save under `.review/M1-06/` (gitignored).
- Plain language a non-crypto reader understands; numbers only if measured (claims discipline).
- Owner reviews, edits and posts, then pastes the post URL as a comment on this issue.

## Out of scope
- Posting from any account other than the owner's; paid promotion.
- Claims about prizes, partnerships or endorsement by CoinGecko or Superteam.
- Any screenshot showing an API key, `.env`, Vercel/Neon/Helius dashboards, or a private wallet.

## Acceptance Criteria
- [ ] Draft exists at `docs/outreach/x/M1-06-kickoff.md` with both tags and, where data is shown, the attribution line
- [ ] Every number in the draft is traceable to a scan, a fixture or `docs/evidence/` (source noted under the draft)
- [ ] Media contains no secret, key, dashboard or private wallet: the owner checks every image by eye before posting, and the secret scan passes over the draft
- [ ] The owner has posted it and the post URL is commented on this issue

## Deliverables
- `docs/outreach/x/M1-06-kickoff.md` (gitignored), media in `.review/M1-06/` (gitignored)
- The post URL as an issue comment

## Validation Gate
```bash
set -euo pipefail
f=docs/outreach/x/M1-06-kickoff.md
test -s "$f"
grep -q '@coingecko_api' "$f" && grep -q '@superteam' "$f"
! grep -qiE 'x-cg-pro-api-key|api[-_]?key=|sk_live|DATABASE_URL|HELIUS_API_KEY|COINGECKO_API_KEY' "$f" || exit 1
git check-ignore -q "$f"
./scripts/check-no-secrets.sh
```

## Handoff
The post URL feeds the README "Demo" links and the submission checklist (M5-02, M5-04). The next milestone's post ticket reuses the same file layout.
