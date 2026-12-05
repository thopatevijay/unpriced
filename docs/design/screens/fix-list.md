# Screen: fix list

Route `/scan/[id]` once the scan is terminal (replaces the raw event list). Built in M2-07; the
Koinly highlights and filter in M3-05; the full currency picker in M3-06. Vocabulary:
[`../README.md`](../README.md) §5 (tiers), §7 (coverage), §9 (FX, numbers, dates).

## Purpose and five-second message

**These are the events that had no reliable price, largest value first, and each now has a price
with its evidence, or says plainly why it doesn't.**

## Layout

**375 (base)**
```
┌ header: wordmark · wallet · [Currency ▾] ┐
│ FX: hourly, CoinGecko                    │
│ H1 "Prices for your wallet" (serif 2xl)  │
│ CoverageBanner                           │
│ Before/after sentence                    │
│ PricingCoverageSummary (reason chips)    │
│ Filter: [All] [Your trade] [Pool price]… │  (horizontally wrapping chips)
│ ┌ card ───────────────────────────────┐  │
│ │ token            value (right)      │  │
│ │ Sold 7.8M tokens for 0.5543 SOL     │  │
│ │ 5 Dec 2026, 16:04 IST               │  │
│ │ [badge]                             │  │
│ │ [Open receipt]                      │  │
│ └─────────────────────────────────────┘  │
│ …                                        │
│ [Show 50 more]                           │
│ ▸ {n} spam tokens hidden                 │
│ Export (link to export screen)           │
├ footer: Data by CoinGecko API ───────────┤
```

**768 (`md:`)**: the list becomes a table: Token · What happened (with time on a second line) ·
Value · Evidence · Receipt button. Summary and banner full width above it.

**1440 (`lg:` from 1024)**: same table in the 72 rem container; the summary and the before/after
sentence sit side by side above it (8/12 + 4/12). The receipt drawer opens over the right edge
(34 rem) and the table stays visible and scrollable behind it.

## Components

- `CurrencySelect` (minimal `<select>` in M2-07, searchable picker in M3-06) + `FxLabel`. The choice is
  in the URL as `?fiat=`; switching re-reads values without a new scan.
- `CoverageBanner`, `PricingCoverageSummary` (README §7). Reason chips filter the list.
- `BeforeAfter`: one sentence, not a stat tile: "Before: {before} events had no reliable price.
  After Unpriced: {after} still need review." with a "How this is counted" disclosure (definition
  from M2-07; README open question 2). With a Koinly file: "Your Koinly file listed {koinlyRows}
  missing prices. {fixed} of them now have a price."
- `TierFilter`: toggle buttons, one per tier present in the scan, each with its icon, label and
  count; plus "All". Multiple can be on (`aria-pressed`). In the URL as `?tier=`. A "Only my Koinly
  errors" toggle appears when a Koinly file was added (M3-05).
- `FixRow` (table row at 768+, card at 375): sanitised symbol (or the shortened token address when
  there is none) with the address on a second line; what happened in words ("Sold 7.8M tokens for
  0.5543 SOL", "Received 1,250 tokens"); time in the user's zone; value in the chosen currency;
  `TierBadge`; for `needs_review`, the `ReasonChip` and "—" in the value column with "no price" as
  hidden text.
- `needs_review` rows are grouped under reason headings when the filter is on "Needs review" (group
  heading = reason icon + label + count + one-line explanation).
- `SpamRow`: one collapsed line at the end: "{count} spam tokens hidden. Show". Expanded, the spam
  events list with no values and the label "Spam: not priced".
- Sort: value at stake, descending (fixed in M2-07; the column header shows `aria-sort`).
- Pagination: cursor, "Show 50 more".

## States

| State | What the user sees |
|---|---|
| loading | Header, banner and summary placeholders with their labels; the table shows 5 rows of "Loading…" text in the token column. Switching currency keeps the rows and shows "Updating values to {fiat}…" next to the select until values arrive. |
| empty | Every event already had a reliable price: "Nothing to fix. Every event in this wallet already has a reliable price." with links to Export and Dead tokens. A filter with no rows: "No events with this evidence. Clear filter." |
| error | Events fail to load: `error` banner with "Couldn't load the prices. Try again." and a retry button; the coverage banner stays if known. A currency whose FX is missing for some hours: those values show "—" and the line "No {fiat} rate for {count} events; shown in USD." |
| partial | `pricing_coverage` has needs-review counts; history coverage is not `complete`; or a scan stopped at `budget`. All shown in the banner and summary with sizes; rows stay usable. |
| success | All rows priced or explained; the summary reads "{priced} of {total} token movements have a price." |

## Interactions and keyboard path

Tab order: currency select → FX label link → coverage banner link → "How this is counted" → reason
chips → tier filter buttons → table rows (each row: receipt button only; the row itself is not a
tab stop) → "Show 50 more" → spam row "Show" → Export link → footer.
- Enter or Space on a receipt button opens the drawer and puts `?receipt=<legId>` in the URL; closing
  returns focus to that button.
- The filter updates the list in place and announces "{count} events shown" politely.
- Keyboard shortcut: none (no hidden shortcuts at launch).
- Back button closes an open drawer before leaving the page (the URL state does this naturally).

## Copy

| Key | English |
|---|---|
| `fixList.title` | Prices for your wallet |
| `fixList.caption` | Events that need a price, largest value first |
| `fixList.beforeAfter.sentence` | Before: {before} events had no reliable price. After Unpriced: {after} still need review. |
| `fixList.beforeAfter.koinly` | Your Koinly file listed {koinlyRows} missing prices. {fixed} of them now have a price. |
| `fixList.beforeAfter.how` | How this is counted |
| `fixList.filter.label` | Show evidence |
| `fixList.filter.all` | All |
| `fixList.filter.koinlyOnly` | Only my Koinly errors |
| `fixList.filter.count` | {count, plural, one {# event shown} other {# events shown}} |
| `fixList.col.token` | Token |
| `fixList.col.what` | What happened |
| `fixList.col.value` | Value ({fiat}) |
| `fixList.col.evidence` | Evidence |
| `fixList.row.sold` | Sold {amount} tokens for {received} {symbol} |
| `fixList.row.bought` | Bought {amount} tokens for {paid} {symbol} |
| `fixList.row.received` | Received {amount} tokens |
| `fixList.row.sent` | Sent {amount} tokens |
| `fixList.row.noPrice` | no price |
| `fixList.row.receipt` | Receipt |
| `fixList.row.details` | Details |
| `fixList.more` | Show 50 more |
| `fixList.spam.collapsed` | {count, plural, one {# spam token hidden} other {# spam tokens hidden}}. |
| `fixList.spam.show` | Show |
| `fixList.spam.label` | Spam: not priced |
| `fixList.empty.allPriced` | Nothing to fix. Every event in this wallet already has a reliable price. |
| `fixList.empty.filter` | No events with this evidence. |
| `fixList.empty.clearFilter` | Clear filter |
| `fixList.loading.currency` | Updating values to {fiat}… |
| `fixList.error.load` | Couldn't load the prices. |
| `fixList.error.retry` | Try again |
| `fixList.error.fxMissing` | No {fiat} rate for {count} events; shown in USD. |
| `fixList.banner.truncated.title` | = `coverage.history.truncated.title` (shared key, not a copy) |
| `fixList.export` | Export for your tax tool |
| `fx.label` | FX: hourly, CoinGecko |
| `attribution.text` | Data by CoinGecko API |

Row copy is a pattern: "Sold 7.8M tokens for 0.5543 SOL" uses the first row of
`tests/fixtures/coingecko/wallet-trades/pump-trader-recent.json`; other counts in this spec are
placeholders.

## Accessibility notes

- A real `<table>` at 768+ with `<caption>`, `scope="col"`, and `aria-sort="descending"` on Value. At
  375 the cards are a `<ul>` with the same content order; only one of the two is rendered.
- Receipt buttons have unique accessible names ("Receipt for the sale of 7.8M tokens").
- Row height 40 px on desktop with a 32 px receipt button; 44 px buttons on touch and at 375.
- Tier filter buttons expose `aria-pressed` and include the count in their name ("Your trade, 120").
- Value cells right-aligned with tabular figures; "—" always has hidden text "no price".
- Symbols are attacker-controlled: rendered as text only, never as HTML or links.
