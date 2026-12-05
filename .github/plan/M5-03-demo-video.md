---
title: "M5-03 · Demo video ≤3 min"
milestone: "M5 · Submission"
labels: ["docs", "owner"]
blocked_by: ["M5-02"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-09", "P-10", "P-24", "P-26"]
---

## Context

**Design and demo** is scored mostly from the video, and judges watch many. The storyboard
(PROJECT.md §2) puts the pain first, then one powerful loop:

paste → fix list → receipt → currency → dead record → close empty accounts → Koinly export

A video over 3 minutes breaks the submission rules. The owner records the voice and the mainnet
signing scene in the owner's own wallet; agents never sign mainnet.

## Scope

**Worker:**
- `docs/outreach/video-script.md` (gitignored): the narration per storyboard scene with timings that
  add up to ≤ 2:55, plain language, on-screen captions, and the exact wallet, screen and click for
  each scene. Real data only: the demo wallet and real scans, numbers read from the app.
- Silent screen captures of every scene except signing: Playwright video or screen recording against
  production, saved to `.review/M5-03/` (gitignored, `*.mp4` ignored).
- An `ffmpeg` assembly script (in `.review/M5-03/`) for cuts, captions and the end card ("Data by
  CoinGecko API", the roadmap line, URL, repo).

**Owner:**
- Records the voice-over.
- Records the cleanup signing scene with the owner's own wallet: a wallet with empty accounts, or
  devnet footage from M4-03 labelled "devnet".
- Reviews the final cut; uploads to YouTube (unlisted or public) or Loom.

**Worker, after the upload:**
- Adds the link to README "Demo" (replacing `*(M5-03)*`).

## Out of scope

- README content other than the video line: M5-02.
- Any agent-signed mainnet transaction: never.

## Acceptance Criteria

- [ ] Final file duration ≤ 180 s (`ffprobe` output on the issue)
- [ ] Every storyboard scene appears in order; the pain is shown first (owner sign-off on the issue)
- [ ] Frame check: no API key, `.env`, dashboard with keys, or personal data visible (owner confirms after a frame-by-frame scrub of the key moments)
- [ ] "Data by CoinGecko API" is visible on screen at least once during data scenes and on the end card
- [ ] The video URL returns HTTP 200 when logged out, and README "Demo" links it; no `(M5-03)` placeholder remains

## Deliverables

- `docs/outreach/video-script.md` (gitignored)
- The uploaded video (URL); the README Demo line

## Validation Gate

```bash
set -euo pipefail
VIDEO_FILE=${VIDEO_FILE:?path to the final cut}
d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$VIDEO_FILE")
awk -v d="$d" 'BEGIN{exit !(d<=180)}' || { echo "too long: $d s"; exit 1; }
! grep -n '(M5-03)' README.md || exit 1
URL=$(grep -oE 'https://(www\.)?(youtube\.com|youtu\.be|loom\.com|x\.com)/[^) ]+' README.md | head -1)
[ -n "$URL" ]
[ "$(curl -s -o /dev/null -w '%{http_code}' -L "$URL")" = 200 ]
```

## Handoff

- **M5-04** puts the video URL in the Earn answers.
- **M5-GATE** re-checks the URL from a clean clone's README.
