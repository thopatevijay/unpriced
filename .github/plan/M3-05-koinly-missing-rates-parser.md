---
title: "M3-05 · In-browser Koinly \"Missing rates\" parser → matched events highlighted"
milestone: "M3 · Records & Exports"
labels: ["frontend"]
blocked_by: ["M2-GATE"]
estimate: "3h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10"]
---

## Context

A Koinly user's real question is "which of *my* errors does this fix?". Their "Bulk edit in Excel"
export, filtered by "Missing rates", lists exactly those rows. Parsing it **in the browser** answers
the question without the file ever leaving the device (B6 #13, data policy). Scores on
**Usefulness** and on the consumer lens (no manual cross-checking).

## Scope

- `src/core/exports/koinly-missing-rates.ts` (pure):
  - Strict parser for the 21-column bulk-edit header (`ID (read-only), Date (UTC), Type, Tag, …,
    TxHash, Description`, per the tax-formats note §1b). Any other header gives a clear error ("this
    is not a Koinly bulk-edit export").
  - Keeps only `{txHash, currency, date}` per row.
  - Rejects files > 5 MB or > 100,000 rows.
  - Uses a CSV parser with no formula evaluation.
- `matchKoinlyRows(rows, events)`: matches each row to scan events by signature, then by currency
  (symbol / internal-ID part stripped to the symbol, compared to the leg's sanitised symbol and
  mint). Returns matched, already-priced, needs-review and unmatched counts, each with a reason.
- UI in `src/app/scan/[id]/`:
  - a drop zone on the start page and on the fix list ("Optional: add Koinly's Missing rates export")
  - parsing in a Web Worker so the UI stays responsive
  - matched events highlighted in the fix list with a filter "Only my Koinly errors"
  - a summary: "37 of your 41 Koinly errors now have a price; fixed by 4 Custom Prices uploads",
    linking to the M3-03 flow
  - unmatched rows listed with their reason
- Network: only the `{txHash, currency, date}` rows (or their hash, for the scan dedupe key) are
  sent to the API, and only if the scan needs them. The file and the other columns (wallet IDs,
  descriptions) never leave the browser.
- Fixture: `tests/fixtures/koinly/missing-rates-sample.csv` in the exact 21-column header, built
  from a public demo wallet's real signatures. No personal data; never the owner's own export.

## Out of scope

- The Custom Prices exporter and guided flow: M3-03.
- The owner's real-export count by row kind: done in M0-06 (its counts can seed test cases).

## Acceptance Criteria

- [ ] Parser tests: the valid header parses; a wrong header, an oversized file and a formula-like cell are handled; only the three fields are kept (`pnpm vitest run src/core/exports`)
- [ ] Matching tests on the fixture give the expected matched / already-priced / needs-review / unmatched counts
- [ ] A Playwright check in local dev records network requests while a file is dropped: no request body contains a `Description` or `Wallet ID` value, and no multipart upload happens; the request list is attached to the issue
- [ ] The fix-list filter "Only my Koinly errors" shows exactly the matched events (component test)
- [ ] Parsing a 100k-row file keeps the main thread responsive (Web Worker; time posted on the issue)
- [ ] `ui-reviewer` passes against `docs/design/`

## Deliverables

- `src/core/exports/koinly-missing-rates.ts` + tests
- Drop zone, worker and fix-list filter under `src/app/scan/[id]/`
- `tests/fixtures/koinly/missing-rates-sample.csv`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/core/exports src/app/scan
pnpm run typecheck && pnpm run lint
head -1 tests/fixtures/koinly/missing-rates-sample.csv | grep -q '^ID (read-only),Date (UTC),Type,Tag,'
# the parser module never imports a network client
! grep -nE "fetch\(|axios|XMLHttpRequest" src/core/exports/koinly-missing-rates.ts || exit 1
```

## Handoff

- **M3-03** receives the per-token counts for its "fixed by N uploads" summary.
- **M4-06** drops the fixture file in the e2e.
- **M5-03** uses it in the demo, if the owner records one with a real Koinly export.
