---
title: "M5-SUBMIT · Submit on Earn (repo public with the owner's OK)"
milestone: "M5 · Submission"
labels: ["owner"]
blocked_by: ["M5-GATE"]
estimate: "1h"
resources: []
needs: ["P-10", "P-13", "P-22", "P-27", "P-31", "P-34"]
---

## Context

Everything counts only if the submission lands complete before **15 Dec 2026 23:59 UTC** (target 18:00
UTC, a 6 h buffer) in **one track: Consumer Apps**. Making the repo public and submitting are owner
actions: agents never make the repo public (CLAUDE.md "Never"). Judges score every rubric criterion
from what is submitted here.

## Scope

**Owner, in one sitting after M5-GATE passes:**
1. Make the repo public: `gh repo edit <owner>/unpriced --visibility public
   --accept-visibility-change-consequences`, or GitHub Settings → Danger zone.
2. In a logged-out browser:
   - open the repo, README, screenshots, the live app and the video
   - run one scan of the demo wallet on the live app
3. Fill the Superteam Earn form for "Long Tail", **Consumer Apps** track, from
   `docs/outreach/earn-submission.md` (M5-04):
   - name, one-line pitch
   - repo URL, video URL, live app link
   - "What role does Coingecko API play"
   - "How does your project use Solana?"
   - X handles
4. Submit; save the confirmation (screenshot to `.review/M5-SUBMIT/`, gitignored).
5. **Launch post on X** (build in public): the worker drafts `docs/outreach/x/M5-SUBMIT-launch.md` (gitignored) with the public repo, the live app, the video, and tags @coingecko_api and @superteam plus "Data by CoinGecko API". The owner posts it after submitting and comments the URL here. Same rules as the M1-06…M5-05 post tickets: no keys, dashboards or private wallets in media; measured numbers only.
6. Keep the hosted app, the Sentry alerts and the CoinGecko budget guard running through results
   (22 Dec 12:00 UTC); note that the free Analyst key ends 31 Dec.

**Worker (optional, after the owner submits):**
- Verifies the public state with the checks below and posts them on the issue.

## Out of scope

- Any code or README change: a problem found here goes back to the owning ticket and M5-GATE re-runs.
- Entering more than one track: never.

## Acceptance Criteria

- [ ] The repo is public (`gh repo view --json visibility` → `PUBLIC`)
- [ ] The live app, the video and the repo open logged out (HTTP 200)
- [ ] The Earn submission is confirmed before 15 Dec 23:59 UTC, with every field filled; the confirmation screenshot and the submission time are recorded on the issue
- [ ] Exactly one track (Consumer Apps) is entered

## Deliverables

- The public repo, the Earn submission, the confirmation recorded on the issue

## Validation Gate

```bash
set -euo pipefail
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
[ "$(gh repo view "$REPO" --json visibility -q .visibility)" = PUBLIC ]
[ "$(curl -s -o /dev/null -w '%{http_code}' "https://github.com/$REPO")" = 200 ]
LIVE_URL=$(curl -fsS "https://raw.githubusercontent.com/$REPO/main/README.md" | grep -oE 'https://[a-z0-9.-]+\.vercel\.app' | head -1)
VIDEO=$(curl -fsS "https://raw.githubusercontent.com/$REPO/main/README.md" | grep -oE 'https://(www\.)?(youtube\.com|youtu\.be|loom\.com|x\.com)/[^) ]+' | head -1)
for u in "$LIVE_URL" "$VIDEO"; do
  [ "$(curl -s -o /dev/null -w '%{http_code}' -L "$u")" = 200 ] || { echo "not 200: $u"; exit 1; }
done
date -u +%FT%TZ   # must be before 2026-12-15T23:59Z
```

## Handoff

- Results on 22 Dec 12:00 UTC. The owner keeps the app running and watches the alert emails until then.
- BL-01 holds the post-hackathon roadmap items (PROJECT.md §11).
