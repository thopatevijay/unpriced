---
title: "M3-03 · Koinly Custom Prices exporter + guided per-token flow"
milestone: "M3 · Records & Exports"
labels: ["backend", "frontend"]
blocked_by: ["M2-GATE"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10"]
---

## Context

Koinly is the tool whose users quote the pain ("over 30 pages of errors"). Re-importing transactions
duplicates synced wallets, and synced transactions accept only tag/description edits, so the
duplicate-free fix is **Custom Prices**: one `Date,Rate` file per token (ADR 0007,
`docs/research/notes/kickoff-tax-formats.md` §1c). Storyboard scene 2:25–2:50 exports it. Scores on
**Usefulness** (hours of manual entry removed) and **Design and demo** (a guided flow a newcomer can
follow).

## Scope

- `src/core/exports/koinly-custom-prices.ts` (pure):
  - Input: a scan's legs with non-`needs_review` price assignments, grouped by mint.
  - Output per mint: CSV with header `Date,Rate,Source`; `Date` = `YYYY-MM-DD HH:mm:ss` UTC (the
    event's block time); `Rate` = USD unit price, plain decimal, no currency symbol, no exponent;
    `Source` = `Data by CoinGecko API · <tier> · <receipt public link>` (Koinly ignores extra
    columns).
  - Two rows of one mint at the same second: later rows shift +1 s (documented in the guide text and
    in a test). If M0-06 recorded a different matching rule (nearest vs previous rate), follow
    M0-06's issue comment and cite it in the code comment.
  - Only the user's own event prices; never a bulk series.
  - `needs_review` legs are excluded and counted.
- `GET /api/scans/:id/exports/koinly-custom-prices` (zod-validated params):
  - with `?mint=<mint>`: one token's CSV (`Content-Disposition` file name `unpriced-<symbol-sanitised>-<mint8>.csv`)
  - without it: the per-token index (mint, symbol, rows, USD value at stake, needs_review count)
  - generated on request (no exports table)
- `src/app/scan/[id]/export/koinly/`: the guided flow.
  - Up front: "N tokens to upload, about M minutes", tokens ordered by value at stake.
  - Per token, a step card: the download button; the mint with a copy button; the exact Koinly path
    (Settings → Custom prices → Import, pick the token by contract address, price currency USD); a
    "Done" tick kept in local storage only.
  - The plain-language explanations from the tax-formats note §5 (no duplicate uploads, UTC, USD).
  - "Data by CoinGecko API" attribution.
  - Empty, loading and error states.

## Out of scope

- Parsing the user's Koinly "Missing rates" export: M3-05.
- Awaken/KoinX/CoinTracker/generic formats and the shared CSV-injection guard: M3-04 (this exporter
  uses that guard for the `Source` text cell; if M3-04 has not landed, build the guard in
  `src/core/exports/csv.ts` here and M3-04 reuses it; one implementation only).
- The owner's real Koinly import check ("0 errors"): M5-01. The README claims it only after that.

## Acceptance Criteria

- [ ] Golden-file tests: a fixture-built scan produces byte-exact CSVs in `tests/fixtures/exports/koinly/` (`pnpm vitest run src/core/exports`)
- [ ] Tests cover: same-second collision (+1 s), `needs_review` excluded and counted, no exponent notation for tiny rates (e.g. 0.000000012), UTC date format
- [ ] Every row's `Source` contains "Data by CoinGecko API" and a receipt link (test)
- [ ] The index orders tokens by USD value at stake, descending (test)
- [ ] `curl` of both endpoints against local dev with a real scan returns 200 and valid CSV/JSON; an unknown scan id returns 404 with the `{code,message}` shape
- [ ] `ui-reviewer` passes the guided flow against `docs/design/`

## Deliverables

- `src/core/exports/koinly-custom-prices.ts` + tests
- `src/app/api/scans/[id]/exports/koinly-custom-prices/route.ts`
- `src/app/scan/[id]/export/koinly/`
- `tests/fixtures/exports/koinly/` golden files

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/core/exports
pnpm run typecheck && pnpm run lint
for f in tests/fixtures/exports/koinly/*.csv; do
  head -1 "$f" | grep -qx 'Date,Rate,Source' || { echo "bad header: $f"; exit 1; }
  ! grep -qE '[0-9]e[-+]?[0-9]' "$f" || { echo "exponent in $f"; exit 1; } || exit 1
done
```

## Handoff

- **M3-05** links matched Koinly rows to this flow ("these 37 rows are fixed by 4 uploads").
- **M3-GATE** generates the files from a real scan.
- **M5-01** (owner) imports one file into Koinly and records the result; **M5-02** only then claims "0 errors".
