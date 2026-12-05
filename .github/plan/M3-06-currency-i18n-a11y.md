---
title: "M3-06 · Currency picker, i18n scaffold (next-intl), Intl formatting, a11y pass"
milestone: "M3 · Records & Exports"
labels: ["frontend"]
blocked_by: ["M2-GATE"]
estimate: "3h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10"]
---

## Context

"Would someone in Lagos, Berlin or Jakarta use this?": only if the numbers show in their currency
and their locale's format. Storyboard scene 1:30–1:55 switches to INR, then BRL, instantly; fiat is
applied at read time (ADR 0005). WCAG 2.2 AA and plain language serve the rubric's consumer lens
("could someone new to crypto use it without help?") and **Design and demo**.

## Scope

- Currency picker (header of the scan pages):
  - lists only currencies with CoinGecko price history, from the M2-03 currency list
  - searchable by code and name
  - the choice is kept in the URL (`?fiat=`) and in local storage
  - switching refetches the read endpoints only (no re-scan)
  - the label "FX: hourly, CoinGecko" sits next to every converted value
- next-intl scaffold:
  - `messages/en.json`, the locale config, all user-visible strings moved to keys
  - English only at launch
  - a key-coverage check (`pnpm i18n:check`): every key used in `src/app` exists in `en.json`, and no
    hard-coded JSX text outside an allowlist
- Intl formatting helpers in `src/app/lib/format.ts`:
  - fiat with `Intl.NumberFormat`
  - token amounts from raw u64 strings + decimals with bigint arithmetic (no floats before display),
    compact notation for very small unit prices with the full value in a tooltip
  - dates in the user's time zone with UTC shown alongside
- a11y pass on every existing screen (landing, progress, fix list, receipt drawer, dead list/record,
  export screens):
  - axe via `@axe-core/playwright` (add as a dev dependency at the version current on the day,
    verified with `npm view`) in `tests/e2e/a11y.spec.ts`, run against local dev with a real completed scan
  - keyboard paths, focus traps (receipt drawer), visible focus, reduced motion

## Out of scope

- Translations beyond English (keys are ready; adding languages is roadmap).
- The FX table and currency list: M2-03.
- Keyless e2e replay of the a11y spec: M4-06 folds it into `pnpm test:e2e`.

## Acceptance Criteria

- [ ] Switching USD → INR → BRL on a completed scan changes values with no new scan and no CoinGecko call (the scan's call counter is unchanged; posted on the issue)
- [ ] The picker never lists a currency missing from the M2-03 list (test)
- [ ] `pnpm i18n:check` passes, and fails when a hard-coded string is added (shown on the issue)
- [ ] Format tests: `"1"` with 9 decimals → `0.000000001`; a u64-max raw amount formats without precision loss; INR uses lakh grouping in `en-IN`; dates show local time + UTC
- [ ] `pnpm exec playwright test tests/e2e/a11y.spec.ts` reports 0 serious/critical axe violations on every screen listed in Scope
- [ ] `ui-reviewer` passes (WCAG 2.2 AA)

## Deliverables

- Currency picker component; `messages/en.json`; the next-intl config; `src/app/lib/format.ts` + tests
- `pnpm i18n:check` script
- `tests/e2e/a11y.spec.ts`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/app/lib
pnpm i18n:check
pnpm run typecheck && pnpm run lint
# a11y needs local dev running with a completed real scan (make up; see the ticket)
pnpm exec playwright test tests/e2e/a11y.spec.ts --reporter=line | tee "$TMPDIR/m3-06-a11y.txt"
```

## Handoff

- **M3-02, M3-03, M3-04, M3-05** use the format helpers and message keys (any of them landing first adds keys to `en.json`; this ticket reconciles).
- **M4-06** runs `a11y.spec.ts` keyless against replayed responses.
- **M5-03** uses the INR/BRL switch in the video.
