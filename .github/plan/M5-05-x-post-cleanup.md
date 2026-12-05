---
title: "M5-05 · Build in public on X: Close empty token accounts safely: simulate, sign, reclaim rent"
milestone: "M5 · Submission"
labels: ["owner", "docs"]
blocked_by: ["M4-GATE"]
estimate: "0.5h"
resources: []
needs: ["P-10", "P-22"]
---

## Context
CoinGecko asked registered builders to "share your progress on X and tag @coingecko_api and @superteam". Posting at each milestone builds visibility with the people who judge (CoinGecko API team, Superteam), and shows the work was built from 1 Dec onwards (the prior-work rule). It supports the Design and demo and Usefulness criteria, through early reactions and user feedback.

This ticket follows the gate of the previous milestone (M4-GATE) so it never holds a build ticket. A worker drafts; **the owner posts** from their own X account.

## Scope
- Draft one post (or a short thread of ≤ 4 posts) into `docs/outreach/x/M5-05-cleanup.md` (gitignored), covering: The cleanup flow on devnet (or a real user-signed mainnet close by the owner): the simulation showing lamports per account, the instruction allowlist ('we never ask you to approve transfers'), plus a teaser for the demo video.
- Tag **@coingecko_api** and **@superteam**; add the "Data by CoinGecko API" credit when data is shown; link the repo only once it is public (M5-SUBMIT); otherwise link nothing or the live app.
- Prepare the media: a GIF of simulate → wallet sign → rent reclaimed. Save under `.review/M5-05/` (gitignored).
- Plain language a non-crypto reader understands; numbers only if measured (claims discipline).
- Owner reviews, edits and posts, then pastes the post URL as a comment on this issue.

## Out of scope
- Posting from any account other than the owner's; paid promotion.
- Claims about prizes, partnerships or endorsement by CoinGecko or Superteam.
- Any screenshot showing an API key, `.env`, Vercel/Neon/Helius dashboards, or a private wallet.

## Acceptance Criteria
- [ ] Draft exists at `docs/outreach/x/M5-05-cleanup.md` with both tags and, where data is shown, the attribution line
- [ ] Every number in the draft is traceable to a scan, a fixture or `docs/evidence/` (source noted under the draft)
- [ ] Media contains no secret, key, dashboard or private wallet: the owner checks every image by eye before posting, and the secret scan passes over the draft
- [ ] The owner has posted it and the post URL is commented on this issue

## Deliverables
- `docs/outreach/x/M5-05-cleanup.md` (gitignored), media in `.review/M5-05/` (gitignored)
- The post URL as an issue comment

## Validation Gate
```bash
set -euo pipefail
f=docs/outreach/x/M5-05-cleanup.md
test -s "$f"
grep -q '@coingecko_api' "$f" && grep -q '@superteam' "$f"
! grep -qiE 'x-cg-pro-api-key|api[-_]?key=|sk_live|DATABASE_URL|HELIUS_API_KEY|COINGECKO_API_KEY' "$f" || exit 1
git check-ignore -q "$f"
./scripts/check-no-secrets.sh
```

## Handoff
The post URL feeds the README "Demo" links and the submission checklist (M5-02, M5-04). The next milestone's post ticket reuses the same file layout.
