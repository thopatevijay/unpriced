---
title: "M1-05 · Skeleton UI: paste → progress → raw event list, deployed"
milestone: "M1 · Walking Skeleton"
labels: ["frontend"]
blocked_by: ["M1-02", "M1-03", "M1-04"]
estimate: "4h"
resources: ["DEPLOY"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10", "P-11", "P-19", "P-32"]
---

## Context

The walking skeleton proves every layer works together in production: browser → API → Workflow → Helius → Postgres → browser. Execution is judged on a live link, and a deploy path proven on day 2 removes the riskiest unknown before pricing work starts. The first screen must explain itself to a judge in five seconds.

## Scope

- `src/app/page.tsx`: the start screen per `docs/design/screens/start.md`.
  - Paste a wallet with client-side address validation; the server stays authoritative.
  - Submit to `POST /api/scans`, then route to the scan page.
  - Error states: invalid address, 429 (show the retry time), 503 daily cap, 403 bot.
- `src/app/scan/[id]/page.tsx`: the progress view per `docs/design/screens/scan-progress.md`.
  - TanStack Query polls `GET /api/scans/:id` every 2 s.
  - Polling backs off to 5–10 s after 2 min, and stops when the scan is terminal or the tab is hidden (ADR 0010).
  - Live counters: transactions read / total.
  - States in plain words, including `waiting_for_data` and `failed`.
  - The `history_coverage` banner.
- The raw event list on the same page: `GET /api/scans/:id/events`, paginated.
  - Columns: time (UTC plus local), kind, legs (mint shortened, amount formatted from raw + decimals at display only), and the signature linked to a public explorer.
  - Empty, loading and error states.
- "Data by CoinGecko API" footer slot (the attribution is required wherever data is shown from M2 on; add it now).
- Tokens from `src/app/styles/tokens.css`. Copy goes through string keys in one messages file (next-intl wiring comes in M3-06).
- Production deploy of `main` through the M0-07 pipeline. Record the URL in `.dev-refs.md` (it is gitignored).

## Out of scope

- Prices, tiers, receipt drawer, currency switch (M2-07). Wallet connect (M4-03). Koinly file drop (M3-05). Full i18n and a11y pass (M3-06).

## Acceptance Criteria

- [ ] `tests/e2e/skeleton.spec.ts` (Playwright, replaying recorded M0-03 Helius responses through the app's normal adapters with no keys): paste a fixture wallet → progress counters advance → the scan reaches a terminal state → the event list shows exactly the fixture's transaction count across pages.
- [ ] Invalid address, 429, 503 and 403 each render their designed error state (e2e with route interception of the API response only).
- [ ] Polling stops when the scan is terminal and while `document.visibilityState === "hidden"`. The e2e test counts the requests.
- [ ] Screenshots at 375/768/1440 in light and dark, for every state (empty, loading, progress, waiting_for_data, failed, complete with events, the coverage banner), are saved under `.review/M1-05/`. axe reports zero serious or critical violations.
- [ ] `ui-reviewer` (fresh context, never the builder) returns `VERDICT: PASS` against `start.md` and `scan-progress.md`. Post the verdict on the PR.
- [ ] Production: pasting a real public wallet on the production URL reaches `complete` (or `pricing` with all reads done) and lists its events. Post a screenshot and the scan id on the issue.
- [x] ~~LCP ≤ 1.5 s on the start page (Lighthouse mobile run against production; post the number).~~ Dropped by the owner on 2026-12-06 for this hackathon; last measured production median 1,659 ms (3 runs, after #81).
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/app/page.tsx`, `src/app/scan/[id]/page.tsx`, `src/app/scan/[id]/_components/*`, `src/app/messages/en.json`
- `tests/e2e/skeleton.spec.ts`

## Validation Gate

```bash
set -euo pipefail
make up && pnpm db:migrate
pnpm exec playwright test tests/e2e/skeleton.spec.ts --reporter=line
ls .review/M1-05/*.png | wc -l
: "${PROD_URL:?export PROD_URL from .dev-refs.md}"
curl -sf "$PROD_URL" -o "$TMPDIR/m1-05-home.html" && grep -q "CoinGecko" "$TMPDIR/m1-05-home.html"
./scripts/landing-checks.sh
```

## Handoff

- M1-GATE runs the production path end to end.
- M2-07 replaces the raw event list with the fix list and receipt drawer on the same route.
- M3-05 adds the Koinly file drop to the start screen.
- Post the production URL location (`.dev-refs.md`) and the scan id from the proof on the issue.
