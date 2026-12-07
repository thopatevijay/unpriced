---
title: "M2-GATE · M2 gate: storyboard scenes 1–4 run for real"
milestone: "M2 · Core Loop"
labels: ["gate"]
blocked_by: ["M2-01", "M2-02", "M2-03", "M2-04", "M2-05", "M2-06", "M2-07", "M2-08", "M2-09", "M2-10"]
estimate: "1h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-10", "P-14", "P-15", "P-19", "P-20"]
---

## Context

The core loop is the demo, and the demo must be real: a live wallet, live Helius and CoinGecko data, and no demo mode (ADR 0011, data policy). This gate proves storyboard scenes 1–4 (PROJECT.md §2, 0:00–1:55) against a live public mainnet wallet in production, with the accuracy eval green. Records, exports and cleanup (M3, M4) build on it.

## Scope

- **Clean state:**
  - a fresh docker Postgres with all migrations
  - no seed data
  - the full landing chain
  - every unit, integration and e2e suite run with no keys
  - `pnpm eval:accuracy`
- **Production:** confirm that the production deploy serves `main` HEAD, using the M0-08 health route or `vercel ls --prod`.
- **Storyboard scenes on a live public wallet** (the "demo wallet"):
  - It is picked from the M2-08 set. It must contain an own-filled swap, an airdrop priced by candle, and a token→token swap.
  - Record its address in `.dev-refs.md`.
  - **Scene 1 (0:00–0:25, pain):** check that every quote and source in PROJECT.md §2 "Pain" has a working link. The owner's tax-tool error footage is M5-03 material and is not product output.
  - **Scene 2 (0:25–0:45, why):** check that the 68.67% figure links to its CoinGecko research source and resolves.
  - **Scene 3 (0:45–1:30):** on production:
    - paste the demo wallet
    - watch live progress
    - the scan completes
    - the fix list shows
    - open a receipt: the transaction, "N tokens for X SOL", SOL at that second, the value, tier "own fill" and the matching CoinGecko trade, with its public links resolving
  - **Scene 4 (1:30–1:55):**
    - switch to INR, then BRL, with no new scan
    - an airdrop priced by `candle` (or `same_block`), with its receipt
    - a token→token swap as `implied_fill`, with its receipt
- **Evidence:**
  - a Playwright run against production with a trace, saved under `docs/evidence/m2-gate/`
  - screenshots of each scene step
  - the scan id
  - counters, wall time, CoinGecko calls, Helius credits, workflow events and the tier mix

## Out of scope

- Fixing failures here. A failing check reopens the owning M2 ticket, and the gate reruns. Nothing is cut to pass.
- Scenes 5–7: dead-token records and cleanup (M3-GATE and M4-GATE), and exports (M3-GATE).

## Acceptance Criteria

- [ ] From a fresh DB: migrations apply, `./scripts/landing-checks.sh` exits 0, and `pnpm vitest run` plus every e2e spec pass with no API keys in the environment.
- [ ] `pnpm eval:accuracy` exits 0, and `docs/evidence/accuracy.md` on `main` shows:
  - ratio exactness 100%
  - own_fill agreement to 6 significant figures
  - candle-ref within the published bound for ≥ 95%
  - pricing coverage ≥ 90%
- [ ] Production serves `main` HEAD; the SHA is posted.
- [ ] Scenes 1–2: every pain and "why" source link in PROJECT.md §2 returns HTTP 200 (or a documented redirect).
- [ ] Scene 3 runs live on production against the demo wallet:
  - The scan reaches `complete` in ≤ 3 min if the wallet has ≤ 2k transactions; the wall time is posted.
  - The opened receipt shows tier `own_fill` with a CoinGecko trade id.
  - Its GeckoTerminal, CoinGecko and explorer links return 200.
- [ ] Scene 4 runs live on production:
  - The INR and BRL switches change the values with no `POST /api/scans` (Playwright request log).
  - A `candle` or `same_block` airdrop receipt and an `implied_fill` receipt are both shown.
- [ ] No API key appears in any production response, page source, screenshot text or trace. The trace is searched in-shell for the env values.
- [ ] Evidence is committed under `docs/evidence/m2-gate/` and summarised on the issue.

## Deliverables

- `tests/e2e/gate-m2.prod.spec.ts` (runs against `PROD_URL` and the demo wallet)
- `docs/evidence/m2-gate/` (trace, screenshots, `summary.md`)
- A gate report comment on the issue

## Validation Gate

```bash
set -euo pipefail
make down || true
make db-up   # Postgres only; `make up` runs next dev in the foreground and never returns (BL-01)
pnpm db:migrate
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:$((5432 + ${PORT_OFFSET:-0}))/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
./scripts/landing-checks.sh
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm vitest run
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm exec playwright test --grep-invert @prod --reporter=line
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm eval:accuracy
: "${PROD_URL:?export PROD_URL from .dev-refs.md}"
: "${DEMO_WALLET:?export DEMO_WALLET from .dev-refs.md}"
# Production BotID blocks automated POST /api/scans (BL-01 7442929943): start the scan in a browser, export GATE_SCAN_ID
PROD_URL="$PROD_URL" DEMO_WALLET="$DEMO_WALLET" GATE_SCAN_ID="${GATE_SCAN_ID:-}" pnpm exec playwright test tests/e2e/gate-m2.prod.spec.ts --trace on --output "$TMPDIR/m2-gate" --reporter=line
mkdir -p docs/evidence/m2-gate && cp -R "$TMPDIR/m2-gate/." docs/evidence/m2-gate/
for k in COINGECKO_API_KEY HELIUS_API_KEY; do v="${!k:-}"; [ -z "$v" ] || ! grep -rqF "$v" docs/evidence/m2-gate; done
```

## Handoff

- M3-01, M3-03, M3-04, M3-05 and M3-06 start after this gate. They reuse the demo wallet and the production scan id.
- M5-03 (video) records scenes 3–4 on the same wallet.
- Post the gate report, the demo wallet's location in `.dev-refs.md`, and the measured costs per scan.
