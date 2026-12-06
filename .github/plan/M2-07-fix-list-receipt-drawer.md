---
title: "M2-07 · Hero fix list + receipt drawer UI"
milestone: "M2 · Core Loop"
labels: ["frontend", "critical"]
blocked_by: ["M2-06", "M1-04"]
estimate: "7h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10", "P-14", "P-15"]
---

## Context

These are the hero screens for the demo (storyboard 0:45–1:55) and the "Design and demo" criterion. Someone new to crypto sees every event that lacks a reliable price, the tier that priced it, and the reason. One click shows the receipt: their transaction, the CoinGecko record, and the public links. The receipt is what makes the numbers verifiable, and it is how "Coingecko data at work" shows up on screen.

## Scope

- **API:** `GET /api/scans/:id/events?cursor=&fiat=&tier=` is extended with the price assignment, the receipt summary, and the fiat value at read time (M2-03).
  - It is sorted by value at stake, in descending order.
  - It includes the `pricing_coverage` summary and the label "FX: hourly, CoinGecko".
  - Receipts expose endpoint path + params (no key), the response hash, pool, dex, block, candle and the public links.
- **Fix list:** on `src/app/scan/[id]/` it replaces M1-05's raw list, per `docs/design/screens/fix-list.md`.
  - A tier badge on every row: icon + label + colour.
  - A tier filter.
  - needs_review rows are grouped by reason in plain words.
  - Spam is a collapsed count.
  - The `history_coverage` banner.
  - The before/after unpriced count: events with no reliable price, versus after Unpriced.
  - Values are formatted with Intl in the chosen fiat. Amounts are formatted from raw + decimals only at display.
- **Currency switch:** a minimal select over `currencies.ts`, held in the URL as `?fiat=`.
  - Switching re-reads values with no new scan.
  - The full picker, i18n and a11y pass are M3-06.
- **Receipt drawer:** per `docs/design/screens/receipt-drawer.md`, as a client island.
  - It shows "1.2M tokens for 0.48 SOL", the reference price at that second, the unit price and value, the tier with its plain explanation, and the matched CoinGecko trade or candle with the endpoint and params.
  - It links to the GeckoTerminal pool page, the CoinGecko coin page and a Solana explorer for the transaction.
  - It shows the transfer-fee note, "last market price, N days before", or "no market" where they apply.
  - It is reachable by keyboard and traps focus while open. The URL keeps the open receipt, so it can be shared.
- **Attribution:** "Data by CoinGecko API" is visible on the fix list and in the drawer.
- **Symbols:** displayed only after sanitising: URLs stripped, length capped, and the mint shown on hover/focus. The sanitiser is a shared pure function in `src/core/ledger/symbol.ts`. M4-04 extends it for every surface.

## Out of scope

- Dead-token screen (M3-02).
- Exports (M3-03, M3-04).
- Koinly matched-row highlights (M3-05).
- Full currency picker, next-intl wiring and a11y pass (M3-06).

## Acceptance Criteria

- [ ] `tests/e2e/fix-list.spec.ts` replays recorded responses with no keys. It checks:
  - The fix list renders every non-spam event with a tier badge.
  - The tier filter narrows the rows.
  - The spam count matches `pricing_coverage`.
  - Opening an `own_fill` row shows the matched CoinGecko trade id and endpoint.
- [ ] Switching `usd → inr → brl` changes the values and triggers no `POST /api/scans`. The e2e counts the requests.
- [ ] No receipt, page HTML or API response contains the API key. The e2e runs with a sentinel key and greps the responses.
- [ ] Every public link in a fixture receipt is well-formed and points to the expected host (unit test). Live proof posts HTTP 200 for one GeckoTerminal, one CoinGecko and one explorer link.
- [ ] A symbol fixture containing a URL and 200 characters renders sanitised (unit + e2e).
- [ ] Screenshots are saved under `.review/M2-07/` at 375/768/1440, light and dark, for these states:
  - loading
  - empty (no unpriced events)
  - error
  - partial coverage
  - each tier in the drawer
  - waiting_for_data
- [ ] axe reports zero serious or critical violations. The drawer works by keyboard only: open, tab through, Esc closes, and focus returns to the row.
- [ ] `ui-reviewer` (fresh context, never the builder) returns `VERDICT: PASS` against `fix-list.md` and `receipt-drawer.md`. Post the verdict on the PR.
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/app/scan/[id]/_components/{FixList,TierBadge,ReceiptDrawer,CoverageBanner,CurrencySwitch}.tsx`
- `src/app/api/scans/[id]/events/route.ts` (extended), `src/core/ledger/symbol.ts`
- `tests/e2e/fix-list.spec.ts`, `tests/unit/ledger/symbol.test.ts`

## Validation Gate

```bash
set -euo pipefail
make db-up && pnpm db:migrate   # db-up: `make up` runs next dev in the foreground (BL-01)
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:$((5432 + ${PORT_OFFSET:-0}))/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm exec playwright test tests/e2e/fix-list.spec.ts --reporter=line
pnpm vitest run tests/unit/ledger/symbol.test.ts
ls .review/M2-07/*.png | wc -l
./scripts/landing-checks.sh
```

## Handoff

- M2-GATE runs storyboard scenes 3–4 on these screens.
- M3-02, M3-03 and M3-05 add tabs and highlights to the same route.
- M3-06 replaces `CurrencySwitch` with the full picker.
- M4-04 extends `symbol.ts`.
- M4-06 builds the hero e2e from `fix-list.spec.ts`.
