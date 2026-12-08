---
title: "M3-GATE · M3 gate"
milestone: "M3 · Records & Exports"
labels: ["gate"]
blocked_by: ["M3-01", "M3-02", "M3-03", "M3-04", "M3-05", "M3-06", "M3-07", "M3-08", "M3-09", "M3-10"]
estimate: "1h"
resources: ["HELIUS", "COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-10", "P-14", "P-15", "P-19", "P-20"]
---

## Context

M3 makes the product complete for a user: records for dead tokens, every export format, the Koinly
matcher and currency/i18n. M4 hardens and adds cleanup on top of this, so it must work **from a clean
state on a real wallet**, not on a warm dev database (PROJECT.md §8: "records + every export from a
real scan"). Proves **Usefulness** and **Execution**.

## Scope

From a clean state (fresh local Postgres, migrations, seed as defined in M0-02/M1-01):

1. Landing checks, full level.
2. A real live scan of the demo wallet and of one ground-truth wallet that holds a dead token
   (wallet list: the M0-03/M2-08 fixture list).
3. Dead list and one record page; print one record.
4. Every export format downloaded from the real scan; Koinly Custom Prices per-token files.
5. The Koinly fixture file dropped into the fix list; matched counts checked.
6. Currency switch USD → INR → BRL with no new CoinGecko call.
7. a11y spec.

## Out of scope

- Fixing anything found: failures go back to the owning M3 ticket or to BL-01. Features are never
  closed as deferred to pass the gate.

## Acceptance Criteria

- [ ] `./scripts/landing-checks.sh` (full) passes on the gate commit
- [ ] Both real scans end `complete` or `partial`, with `history_coverage` and `pricing_coverage` shown; numbers table posted (events, tiers mix, needs_review by reason, CoinGecko calls, duration)
- [ ] The ground-truth wallet's dead token has a record with the rule that fired and receipts for every fact; the printed PDF is attached
- [ ] Every format endpoint (`koinly-custom-prices`, `awaken`, `koinx`, `cointracker-checklist`, `generic-csv`, `json`) returns 200 for the real scan, and every file contains "Data by CoinGecko API" (KoinX: the file name)
- [ ] The Koinly fixture drop shows the expected matched count
- [ ] Switching currency leaves the scan's CoinGecko call counter unchanged
- [ ] `tests/e2e/a11y.spec.ts`: 0 serious/critical violations
- [ ] `python3 scripts/check-plan.py` passes

## Deliverables

- Gate comment on the issue: the numbers table, AC results, the PDF and screenshots (`.review/M3-GATE/`)

## Validation Gate

```bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
make down || true
APP_PORT=$((3000 + ${PORT_OFFSET:-0}))   # make up serves on this port (BL-01)
make up >"$TMPDIR/m3-gate-up.log" 2>&1 &          # docker Postgres + pnpm dev (M0-02)
for _ in $(seq 150); do curl -fsS localhost:$APP_PORT/api/health >/dev/null && break; sleep 2; done
curl -fsS localhost:$APP_PORT/api/health >/dev/null   # fail after 5 min, never hang (BL-01)
pnpm db:migrate                                    # drizzle migrations (M1-01)
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:$((5432 + ${PORT_OFFSET:-0}))/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
./scripts/landing-checks.sh
python3 scripts/check-plan.py

scan() {  # $1 = wallet; prints "<id> <status>"
  local id s
  id=$(curl -fsS -X POST localhost:$APP_PORT/api/scans -H 'content-type: application/json' \
       -d "{\"wallet\":\"$1\"}" | jq -r .id)
  until s=$(curl -fsS "localhost:$APP_PORT/api/scans/$id" | jq -r .status); \
        [[ $s =~ ^(complete|partial|failed)$ ]]; do sleep 5; done
  echo "$id $s"
}
DEMO=$(jq -r .demo tests/fixtures/wallets.json)
DEAD=$(jq -r .dead_token_wallet tests/fixtures/wallets.json)
read -r ID S < <(scan "$DEMO"); [ "$S" != failed ]
read -r ID2 S2 < <(scan "$DEAD"); [ "$S2" != failed ]
for f in awaken koinx cointracker-checklist generic-csv json; do
  curl -fsS -D "$TMPDIR/h-$f" "localhost:$APP_PORT/api/scans/$ID2/exports/$f" -o "$TMPDIR/m3-$f.out"
  grep -q "Data by CoinGecko API" "$TMPDIR/m3-$f.out" "$TMPDIR/h-$f"
done
curl -fsS "localhost:$APP_PORT/api/scans/$ID2/exports/koinly-custom-prices" | jq -e 'length > 0'
C1=$(curl -fsS "localhost:$APP_PORT/api/scans/$ID2" | jq -e .counters.cgCalls)
curl -fsS "localhost:$APP_PORT/api/scans/$ID2/events?fiat=inr" >/dev/null
curl -fsS "localhost:$APP_PORT/api/scans/$ID2/events?fiat=brl" >/dev/null
[ "$C1" = "$(curl -fsS "localhost:$APP_PORT/api/scans/$ID2" | jq -e .counters.cgCalls)" ]
# The a11y spec starts its own `next dev` on $APP_PORT; Next 16 refuses a second dev server in this directory, so
# stop make up's server first (BL-01 7505079694), wait until the port is free, and bring Postgres back for the spec.
make down
for _ in $(seq 30); do lsof -ti tcp:$APP_PORT -sTCP:LISTEN >/dev/null 2>&1 || break; sleep 1; done
! lsof -ti tcp:$APP_PORT -sTCP:LISTEN >/dev/null 2>&1   # fail, never race, if the port is still held
make db-up
pnpm exec playwright test tests/e2e/a11y.spec.ts --reporter=line
```

## Handoff

- **M4-01..M4-08** start after this gate closes.
- The scan ids and numbers in the gate comment are the M4 baseline (load test and SLO compare against them).
