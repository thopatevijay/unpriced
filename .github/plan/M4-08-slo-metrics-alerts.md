---
title: "M4-08 · SLO metrics + Sentry alerts on the core flow"
milestone: "M4 · Cleanup & Hardening"
labels: ["infra"]
blocked_by: ["M3-GATE"]
estimate: "2h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-16", "P-17", "P-18", "P-29", "P-34"]
---

## Context

During judging nobody watches the app full time. If scans slow down or fail, the owner must learn
it from an alert, not from a judge. The architecture's SLO is **95% of scans with ≤ 2k transactions
complete within 3 minutes**, alerting via Sentry (architecture §9). Supports **Execution**
(production-ready).

## Scope

- Per-scan metrics on `scans`, written in the same transaction as each step's results:
  - `duration_ms`, `tx_count`, `steps`
  - `coingecko_calls`, `coingecko_cache_hits`, `helius_credits`
  - the tier mix (count per tier), needs_review counts by reason
  - terminal status
  - Extend the M1/M2 counters; do not add a second metrics store.
- `src/core/scans/slo.ts` (pure): computes the SLO over a window: eligible scans (≤ 2k
  transactions), the share ≤ 180 s, and failures.
- The daily cron (alongside retention):
  - computes the SLO for the last 24 h
  - sends a Sentry message at warning level when it falls below 95%, with ≥ 5 eligible scans
- Sentry:
  - a scan ending `failed` captures an event tagged with `scanId`, `step`, `status` (no wallet in
    the tags)
  - `waiting_for_data` lasting > 10 min captures a warning
- `scripts/sentry-alerts.ts`, idempotent:
  - creates or updates the Sentry issue-alert rules via the Sentry API, using `SENTRY_AUTH_TOKEN`
    and the org/project slugs from env
  - rules: any `scan_failed` event; an SLO breach message; the CoinGecko credit 50%/80% messages
    from M4-05
  - notification by email to the owner
  - a second run makes no changes
- `docs/evidence/slo.md`: the SQL for the SLO and the current value from the M3-GATE / M4-07 runs.

## Out of scope

- Credit thresholds and the 24 h cache: M4-05. The logging baseline and health route: M0-08.
- Dashboards beyond Sentry and the SQL (not required by the SLO).

## Acceptance Criteria

- [ ] `slo.ts` unit tests: windows with 0, 4, 5 and 100 eligible scans; boundary at exactly 180 s (`pnpm vitest run src/core/scans`)
- [ ] Every completed scan row has all metric columns filled (query over the M4-07 run posted on the issue)
- [ ] `pnpm tsx scripts/sentry-alerts.ts` creates the rules; a second run reports "no changes" (both outputs on the issue)
- [ ] A forced failed scan in local dev appears in Sentry with `scanId` and `step` tags and no wallet address (screenshot in `.review/M4-08/`)
- [ ] `docs/evidence/slo.md` shows the SLO SQL and a measured value

## Deliverables

- Metric columns (migration) and their writes; `src/core/scans/slo.ts` + tests
- The cron SLO check; Sentry captures; `scripts/sentry-alerts.ts`
- `docs/evidence/slo.md`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/core/scans
pnpm run typecheck && pnpm run lint
pnpm tsx scripts/sentry-alerts.ts | tee "$TMPDIR/m4-08-a.txt"
pnpm tsx scripts/sentry-alerts.ts | tee "$TMPDIR/m4-08-b.txt"
grep -qi "no changes" "$TMPDIR/m4-08-b.txt"
grep -q "SELECT" docs/evidence/slo.md
```

## Handoff

- **M4-GATE** checks that the rules exist and the SLO value is current.
- **M5-02** may cite the SLO in the README (measured value only).
- **M5-SUBMIT**: the owner keeps the alert emails on through judging (to 22 Dec).
