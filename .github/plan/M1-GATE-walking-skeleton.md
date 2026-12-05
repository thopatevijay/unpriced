---
title: "M1-GATE · M1 gate"
milestone: "M1 · Walking Skeleton"
labels: ["gate"]
blocked_by: ["M1-01", "M1-02", "M1-03", "M1-04", "M1-05", "M1-06"]
estimate: "1h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-10", "P-14", "P-15", "P-19", "P-20"]
---

## Context

The gate proves the walking skeleton from a clean state before M2 starts. M2's pricing work stands on the M1 pieces: the schema, the durable scan, the ledger and a deployed UI. If any of them is shaky, every pricing number built on top inherits the fault. Execution is scored on a live, judge-runnable app, so production is part of the gate.

## Scope

- Clean state:
  - fresh docker Postgres
  - all migrations applied
  - no seed: the product holds no seed data, and tests load recorded fixtures
- Run the full landing chain and every M1 test suite.
- Production check:
  - Scan a real public wallet end to end on the production URL.
  - Read its counters and `history_coverage`.
- Check each M1 ticket's handoff notes are posted on its issue.

## Out of scope

- Fixing failures inside this ticket. A failing check reopens the owning M1 ticket, and the gate reruns after it is fixed. Features are never cut to pass.

## Acceptance Criteria

- [ ] From a fresh DB: migrations apply in < 60 s, and `./scripts/landing-checks.sh` exits 0.
- [ ] `pnpm vitest run` and `pnpm exec playwright test tests/e2e/skeleton.spec.ts` pass with no API keys in the environment.
- [ ] Production: a real public wallet scan reaches a terminal state, and all three hold:
  - `tx_read == tx_total`
  - `step_count ≤ 10`
  - `history_coverage` is set
  - The UI lists the events. Post the scan id, counters and screenshot on the issue.
- [ ] Repeating the same `POST` returns the same scan id (dedupe works in production).
- [ ] `docs/design/` holds the README and all 7 screen specs, and M1-04 and M1-05 both carry a `ui-reviewer` PASS.
- [ ] The secret scan is clean, and no key appears in the production response bodies of `GET /api/scans/:id` or `/events` (grep with the env value, in-shell only).

## Deliverables

- A gate report comment on the issue: commands run, exit codes, the scan id, counters, Helius credits and workflow events used.

## Validation Gate

```bash
set -euo pipefail
make down || true
make up
pnpm db:migrate
./scripts/landing-checks.sh
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm vitest run
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm exec playwright test tests/e2e/skeleton.spec.ts --reporter=line
for f in start scan-progress fix-list receipt-drawer dead-tokens export cleanup; do test -f "docs/design/screens/$f.md"; done
: "${PROD_URL:?export PROD_URL from .dev-refs.md}"
: "${GATE_SCAN_ID:?the scan id created through the production UI}"
curl -sf "$PROD_URL/api/scans/$GATE_SCAN_ID" > "$TMPDIR/m1-gate-scan.json"
python3 -c "import json,sys;s=json.load(open(sys.argv[1]));assert s['status'] in ('complete','pricing','recording'),s;assert s['tx_read']==s['tx_total'];assert s['step_count']<=10;assert s['history_coverage'];print('ok')" "$TMPDIR/m1-gate-scan.json"
```

## Handoff

- M2-01 and M2-02 start after this gate. Post the gate report and the production scan id; M2-07 reuses that wallet as a comparison point.
