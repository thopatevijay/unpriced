---
title: "M3-08 · Koinly file cap to ~30 MB with matching in the worker; dead-record print spec (one A4 page)"
milestone: "M3 · Records & Exports"
labels: ["frontend"]
blocked_by: ["M3-05", "M3-02"]
estimate: "3h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10"]
---

## Context

Two owner decisions of 2026-12-07 close two M3 follow-ups before M3-GATE.

**Koinly file cap** (BL-01 7479845246, M3-05 handoff on #32):
- M3-05 shipped two caps that disagree. `KOINLY_MAX_BYTES = 5 MiB` binds long before `KOINLY_MAX_ROWS = 100,000`.
- A bulk-edit row with an 88-character signature is about 250 bytes (100,000 fixture rows = 25.4 MB). So any file over roughly 20,000 rows is refused, though Koinly itself exports up to 100,000.
- M3-05's AC5 ("parsing a 100k-row file keeps the main thread responsive") could not be met literally, because a 100k-row file was refused by size before it was read. M3-05 measured the pure parser in Node instead: 914 ms parse + 292 ms match.
- **Owner decision:** raise `KOINLY_MAX_BYTES` to ~30 MB so the 100k-row cap binds, and move matching into the worker. AC5 must now be proven literally.

**Dead-record print size** (BL-01 7480918951 item 1, M3-02 handoff on #29):
- `docs/design/screens/dead-tokens.md` says "Print: body at 11 pt minimum" and M3-02's ticket says "one A4 page". They contradict.
- M3-02 printed facts at 11 pt and the series and Sources appendix at 7–8 pt to fit one A4 page. Letter spills the footer onto page 2 for a 59-day series, and a series of about 300+ days does not fit one page at all.
- **Owner decision:** one A4 page wins. Facts print at ≥ 11 pt; supporting tables (series, sources) may be smaller. Update the spec (`docs/design`) to say so. A US Letter spill is accepted.

Scores on **Usefulness** (a paid Koinly user's whole tax year fits) and **Design and demo** (the printed record is the artefact a holder keeps).

## Scope

Koinly file:
- `src/core/exports/koinly-missing-rates.ts`: set `KOINLY_MAX_BYTES` to 30 MiB (one constant). `KOINLY_MAX_ROWS = 100,000` stays and is now the binding limit.
  - Update the cap test so a 100,000-row file in the 21-column header with real-length signatures is accepted, and 100,001 rows or > 30 MiB is refused.
- Move `matchKoinlyRows` into the Web Worker that already parses the file (`src/app/scan/[id]/_components/koinly/koinly.worker.ts`; today it is called on the main thread in `use-koinly-match.ts`):
  - The main thread posts the scan's `MatchEvent[]` (already fetched from `GET /api/scans/:id/events`) to the worker and receives only the match result (`counts`, `reasons`, `eventKeys`, `byMint`, and the `RowMatch[]` the UI lists).
  - The pure function stays in `src/core/exports` (no framework, no I/O); only the call site moves.
  - The worker is still the only place that holds the file text. Nothing Koinly-derived is sent to the API (M3-05's network rule is unchanged).
- Copy: the "too large" error names the new limits (`koinlyFile.*` keys in `en.json`, through the M3-06 i18n path). No other copy changes.
- A generator for the 100k-row test file: `tests/fixtures/koinly/make-100k.ts`. It repeats the real signatures of `missing-rates-sample.csv` with distinct row IDs; it is generated at test time into `$TMPDIR` and never committed (≈ 25 MB).

Dead-record print:
- `docs/design/screens/dead-tokens.md`, Print and Accessibility sections, gets the owner's rule. Supersede the "body at 11 pt minimum" line with:
  - one record fits one A4 page; that wins over font size
  - facts (Rule met, Last trade, Money left now, Pools, Holders and flags, the disclaimer, the footer) print at ≥ 11 pt
  - supporting tables (daily series table, Sources) may print smaller, never below 7 pt
  - US Letter may spill onto a second page (accepted, owner 2026-12-07)
- The long-series rule, so a ~300+ day series still fits one A4 page:
  - the chart prints every day
  - the printed series table shows the most recent days that fit, with a printed line naming how many days are shown, the total, and where the full table is (on screen and in the JSON export)
  - nothing is aggregated or estimated
- `dead-print.css` (under `src/app/scan/[id]/dead/`) matches the updated spec. Check the current 7–8 pt appendix against it, and add the long-series rule.

## Out of scope

- The other ui-reviewer polish items of BL-01 7480918951 (2)–(11): not part of this decision; they stay on BL-01.
- Value at last trade on the dead pages: M3-09.
- Changing `KOINLY_MAX_ROWS`, the strict header, or what leaves the browser.

## Acceptance Criteria

- [ ] `KOINLY_MAX_BYTES` is 30 MiB; parser tests accept a generated 100,000-row file and refuse 100,001 rows and > 30 MiB (`pnpm vitest run src/core/exports`)
- [ ] `matchKoinlyRows` runs in the worker: a component/unit test shows the main thread receives only the match result, and `grep` finds no `matchKoinlyRows(` call outside the worker and its tests
- [ ] **M3-05 AC5, literally:** dropping a generated 100,000-row file in Chromium (Playwright, local dev) parses and matches it while the main thread stays responsive: no long task over 200 ms on the main thread during parse+match (PerformanceObserver `longtask`), and total time from drop to summary is posted on the issue
- [ ] M3-05's network check still holds on the 100k-row drop: no request body contains a `Description` or `Wallet ID` value and no multipart upload happens (request list attached to the issue)
- [ ] `docs/design/screens/dead-tokens.md` states the one-A4-page rule, facts ≥ 11 pt, supporting tables ≥ 7 pt, the long-series rule and the accepted Letter spill; the old "11 pt minimum" line is gone
- [ ] Print to PDF (Playwright `page.pdf({ format: "A4" })`): the M3-02 record (59-day series) and a record with a ≥ 300-day series each give exactly 1 page; facts measure ≥ 11 pt in computed print styles; both PDFs attached to the issue
- [ ] `ui-reviewer` passes against `docs/design/` (Koinly drop zone states and the printed record)

## Deliverables

- `src/core/exports/koinly-missing-rates.ts` (cap) + tests
- `koinly.worker.ts` doing parse and match; `use-koinly-match.ts` posting to it
- `tests/fixtures/koinly/make-100k.ts` (generator only; output not committed)
- `docs/design/screens/dead-tokens.md` print rule
- `dead-print.css` and the series-table print rule
- PDFs, timing and request list on the issue; screenshots in `.review/M3-08/`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/core/exports src/app/scan
pnpm run typecheck && pnpm run lint
grep -nE "KOINLY_MAX_BYTES *= *30 *\* *1024 *\* *1024" src/core/exports/koinly-missing-rates.ts
# matching runs only in the worker (and the pure module and its tests)
! grep -rn "matchKoinlyRows(" src --include='*.ts' --include='*.tsx' \
  | grep -vE "koinly-missing-rates[^/]*\.ts|worker" || exit 1
! grep -n "11 pt minimum" docs/design/screens/dead-tokens.md || exit 1
grep -qi "one A4 page" docs/design/screens/dead-tokens.md
pnpm exec playwright test tests/e2e/koinly-missing.spec.ts --reporter=line
```

## Handoff

- **M3-GATE** drops the Koinly fixture and prints one record against the updated spec.
- **M4-06** can drop a generated 100k-row file in the e2e if run time allows; the fixture drop stays the default.
- **M5-02/M5-03** may state the limit "up to 100,000 rows" (measured here).
- Update BL-01 7479845246 and 7480918951 (item 1) to fixed with this PR.
