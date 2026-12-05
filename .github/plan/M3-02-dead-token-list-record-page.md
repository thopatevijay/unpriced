---
title: "M3-02 · Dead-token list + print-CSS record page"
milestone: "M3 · Records & Exports"
labels: ["frontend"]
blocked_by: ["M3-01"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10"]
---

## Context

Storyboard scene 1:55–2:25 shows a dead-token record: last trade, liquidity falling to ~0, no tax
claim. This is the visible half of pillar 3 and scores on **Usefulness** and **Design and demo**. The
consumer lens applies: someone new to crypto must understand "this token's market ended on <date>"
without help. A printable page replaces a PDF renderer (B6 #21).

## Scope

- `src/app/scan/[id]/dead/page.tsx`: the dead-token list for a scan. Per token: symbol (sanitised
  display; the mint is the identity and is always shown, shortened with copy), the rule that fired in
  plain language ("No trades for 47 days" / "Less than $100 left in all its markets"), last trade
  date (user time zone, with UTC), and value held at last trade in the selected currency.
- `src/app/scan/[id]/dead/[mint]/page.tsx`: the record page.
  - Facts table: last trade time and size, reserve now, pools with status (inactive, bonding curve,
    graduated), top-10 holder share, security flags, the rule that fired
  - Liquidity-over-time chart from the daily series (accessible: a data table alternative)
  - Receipts: each fact links to its CoinGecko endpoint description and the public GeckoTerminal /
    CoinGecko page
  - `record_coverage` gaps shown as "CoinGecko had no data for …", never hidden
  - "Data by CoinGecko API" attribution, and a fixed disclaimer: "Facts only. This is not tax advice."
- Print CSS (`@media print`): one record per page, A4 and Letter, links printed as URLs, no nav or
  buttons, scan id and generation time in the footer. A "Print / save as PDF" button calls
  `window.print()`.
- Empty state (no dead tokens), loading and error states, per `docs/design/`.
- Fixed copy lives in i18n message keys (the next-intl scaffold may land in parallel in M3-06; until
  then keys go in the shared English messages file M1-04/M3-06 define).

## Out of scope

- The records engine and data: M3-01.
- JSON/CSV export of records: M3-04.
- Currency picker and Intl helpers themselves: M3-06 (this ticket uses the existing fiat-at-read-time API).

## Acceptance Criteria

- [ ] Component tests render the list and record page from `dead_records` rows built from M3-01 fixtures (`pnpm vitest run src/app/scan`)
- [ ] The list shows the empty state when a scan has no dead tokens (test)
- [ ] Every fact on the record page has a working receipt link; `record_coverage` gaps render as text (test)
- [ ] `grep -riE "loss|deduct|write.?off|negligible" src/app/scan/\[id\]/dead` prints nothing except the fixed "not tax advice" disclaimer key
- [ ] Print: a Playwright `page.pdf()` of one record (local dev, real scan of a wallet with a dead token) is one page in A4, with no buttons; the PDF is attached to the issue
- [ ] "Data by CoinGecko API" is visible on both pages (test)
- [ ] `ui-reviewer` passes against `docs/design/` (WCAG 2.2 AA contrast, keyboard, chart alternative)

## Deliverables

- `src/app/scan/[id]/dead/page.tsx`, `src/app/scan/[id]/dead/[mint]/page.tsx`, their components and print CSS
- Component tests next to them
- Screenshots in `.review/M3-02/`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/app/scan
pnpm run typecheck && pnpm run lint
! grep -rniE "loss|deduct|write.?off|negligible" "src/app/scan/[id]/dead" | grep -v "notTaxAdvice" || exit 1
grep -rqE "Data by CoinGecko API|attribution" "src/app/scan/[id]/dead"
```

## Handoff

- **M3-GATE** opens a record from a real scan and prints it.
- **M4-06** adds the record page to the e2e hero flow.
- **M5-02 / M5-03** use the record page for a screenshot and the 1:55 scene.
