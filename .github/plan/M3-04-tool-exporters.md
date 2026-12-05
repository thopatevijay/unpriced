---
title: "M3-04 · Awaken / KoinX / generic CSV+JSON exporters, CoinTracker checklist, CSV-injection guard, attribution"
milestone: "M3 · Records & Exports"
labels: ["backend"]
blocked_by: ["M2-GATE"]
estimate: "5h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10"]
---

## Context

Pillar 4 (exports into existing tools) turns the fix list into minutes of work instead of hours.
Each tool gets the format that avoids duplicates (ADR 0007, `docs/research/notes/kickoff-tax-formats.md`
§5). These formats are dossier features and are not cut; their pitch claims wait for a test wallet
(B6 #21). Scores on **Usefulness** and on **Coingecko data at work** (attribution on every file).

## Scope

All formatters are pure, in `src/core/exports/`, and take the scan's events, legs, price
assignments, FX (applied at read time) and dead records.

- `csv.ts`: the shared CSV writer.
  - RFC 4180 quoting.
  - Formula-injection guard on every **text** cell: a leading `= + - @`, tab or CR gets a `'` prefix.
    Numbers come from typed values, so a negative number is never prefixed.
  - Symbols are taken already sanitised (M4-04 hardens the sanitiser).
- `awaken.ts`: the full-wallet CSV with `Date` (`MM/DD/YYYY HH:MM:SS`, UTC), Received/Sent Quantity,
  Currency and Fiat Amount (slot-numbered columns per Awaken's published example; confirm the exact
  header spelling against the sample CSV and cite it in a code comment), Fee Amount/Currency,
  Transaction Hash, `Notes` (carries "Data by CoinGecko API · <tier>"), Tag. USD values.
- `koinx.ts`: the KoinX Custom File with the 20 documented columns: `Date and Time (UTC)`, the
  `… Amount in Base Currency` value columns in the user's chosen fiat when KoinX supports it (USD,
  EUR, INR), otherwise USD, and the contract-address columns. Attribution goes in the file name and
  on the download screen (KoinX has no free-text column).
- `cointracker-checklist.ts`: the checklist (CSV + on-screen table). Columns: tx hash, UTC time,
  mint, symbol, quantity, unit price, total, and the action ("Edit cost basis" on receive/buy, "Edit
  proceeds" on sell). It is not an import file.
- `generic.ts`: a generic CSV (one row per leg: signature, time, kind, mint, symbol, raw amount,
  decimals, amount, USD unit price, fiat unit price, fiat, tier, receipt link, reason, source) and a
  JSON document of the whole scan (including `history_coverage`, `pricing_coverage` and the dead
  records), each with an attribution field.
- `GET /api/scans/:id/exports/:format`, with `format ∈ {awaken, koinx, cointracker-checklist,
  generic-csv, json}` and `?fiat=`; zod-validated; generated on request; `{code,message}` errors.
- Export screen `src/app/scan/[id]/export/page.tsx`:
  - lists every format, with the Koinly guided flow from M3-03 first
  - the "replaces your synced wallet; do not upload alongside it" warning for Awaken and KoinX
  - an "incomplete history" banner whenever `history_coverage` ≠ `complete`
  - attribution

## Out of scope

- Koinly Custom Prices: M3-03.
- Hardening symbol sanitising and the STRIDE review: M4-04.
- Claims in the README about Awaken: M5-02, after a test wallet confirms the pain.

## Acceptance Criteria

- [ ] Golden-file tests for every format from one fixture-built scan (`tests/fixtures/exports/<format>/`) pass: `pnpm vitest run src/core/exports`
- [ ] Injection test: a token symbol `=HYPERLINK("http://x")` and a Notes cell starting `+` come out prefixed with `'`; a negative number is unchanged
- [ ] Every format carries "Data by CoinGecko API" (in a column, a field, or for KoinX the file name); a test asserts it per format
- [ ] Exports hold only the user's own events: a test asserts the row count equals the scan's priced legs (plus checklist/needs-review rows) and no other series
- [ ] The JSON export validates against its zod schema and includes `history_coverage`, `pricing_coverage` and the dead records
- [ ] `curl` of every format against local dev with a real scan returns 200; the banner shows on a scan whose `history_coverage` ≠ `complete` (component test)
- [ ] `needs_review` legs appear in generic CSV/JSON and the checklist with their reason, and are never given an invented value (test)

## Deliverables

- `src/core/exports/{csv,awaken,koinx,cointracker-checklist,generic}.ts` + tests
- `src/app/api/scans/[id]/exports/[format]/route.ts`
- `src/app/scan/[id]/export/page.tsx`
- `tests/fixtures/exports/{awaken,koinx,cointracker-checklist,generic}/`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/core/exports
pnpm run typecheck && pnpm run lint
for d in awaken koinx cointracker-checklist generic; do
  ls tests/fixtures/exports/$d/* >/dev/null
done
# no unguarded formula cell in any golden CSV
! grep -hE '(^|,)"?[=+@]' tests/fixtures/exports/*/*.csv || exit 1
```

## Handoff

- **M3-03** shares `csv.ts` (one guard implementation).
- **M3-GATE** downloads every format from a real scan.
- **M4-04** reviews the guard and sanitiser in the STRIDE pass.
- **M4-06** downloads one export in the e2e.
