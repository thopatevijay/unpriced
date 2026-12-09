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
│ Next steps: Export · Tokens that stopped │
│   trading (links)                        │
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
- `BeforeAfter`: one sentence, not a stat tile: "Before: {before} events moved a token other than SOL,
  USDC or USDT. After Unpriced: {after} of them still need review." with a "How this is counted"
  disclosure. Definition (decided in M2-07, README open question 2): **before** = this scan's non-spam
  events that moved at least one token other than SOL, USDC and USDT (the tokens a price list of major
  coins covers); **after** = those of them whose main token movement (the row's badge) is still `needs_review`, so they appear under the Needs review filter.
  Spam is counted in neither. Both are counts of events from the scan itself, never estimates. With a
  Koinly file (M3-05): "Your Koinly file listed {koinlyRows} missing prices. {fixed} of them now have a
  price."
- `TierFilter`: toggle buttons, one per tier present in the scan, each with its icon, label and
  count; plus "All". Multiple can be on (`aria-pressed`). In the URL as `?tier=`. A "Only my Koinly
  errors" toggle appears when a Koinly file was added (M3-05).
- `FixRow` (table row at 768+, card at 375): sanitised symbol (or the shortened token address when
  there is none) with the address on a second line; what happened in words ("Sold 7.8M tokens for
  0.5543 SOL", "Received 1,250 tokens"); time in the user's zone; the value of the movement the row
  describes (its main token movement, owner decision 3 on #24) in the chosen currency;
  `TierBadge`; for `needs_review`, the `ReasonChip` and "—" in the value column with "no price" as
  hidden text.
- `needs_review` rows are grouped under reason headings when the filter is on "Needs review" (group
  heading = reason icon + label + count + one-line explanation).
- `SpamRow`: one collapsed line at the end: "{count} spam tokens hidden. Show". Expanded, the spam
  events list with no values and the label "Spam: not priced".
- Sort: the event's value at stake, descending (fixed in M2-07): the most money that moved in the event,
  which for a swap can be the other side. Owner decision 3 on #24 (2026-12-07): a row's Value is the value of
  its own movement, so the sort key is not a column. The list says so in plain words above the table
  (`fixList.sort.label`), and no column carries `aria-sort` (it would claim the Value column is the sort key).
- While more pages exist, "Showing {shown} of {total} events" sits above "Show 50 more".
- Pagination: cursor, "Show 50 more".

## States

| State | What the user sees |
|---|---|
| loading | Header, banner and summary placeholders with their labels; the table shows 5 rows of "Loading…" text in the token column. Switching currency keeps the rows and shows "Updating values to {fiat}…" next to the select until values arrive. |
| empty | Every event already had a reliable price: "Nothing to fix. Every event in this wallet already has a reliable price." with the "Next steps" links to Export and to the dead-token list (`/scan/[id]/dead`, "Tokens that stopped trading"), both carrying the shown currency. The dead-token link is always shown: a scan with no dead-token records opens that screen's empty state (BL-01 7543610484). A filter with no rows: "No events with this evidence. Clear filter." |
| error | Events fail to load: `error` banner with "Couldn't load the prices. Try again." and a retry button; the coverage banner stays if known. A currency whose FX is missing for some hours: those values show the USD value labelled "USD" (never "—"), with the line "No {fiat} rate for {count} events; shown in USD." (owner decision 2026-12-08, BL-01 7472005503 item 3) |
| partial | `pricing_coverage` has needs-review counts; history coverage is not `complete`; or a scan stopped at `budget`. All shown in the banner and summary with sizes; rows stay usable. |
| success | All rows priced or explained; the summary reads "{priced} of {total} token movements have a price." |

## Interactions and keyboard path

Tab order: currency select → FX label link → coverage banner link → "How this is counted" → reason
chips → tier filter buttons → table rows (each row: receipt button only; the row itself is not a
tab stop) → "Show 50 more" → spam row "Show" → Export link → "Tokens that stopped trading" link → footer.
- Enter or Space on a receipt button opens the drawer and puts `?receipt=<legId>` in the URL; closing
  returns focus to that button.
- The filter updates the list in place and announces "{count} events shown" politely.
- Keyboard shortcut: none (no hidden shortcuts at launch).
- Back button closes an open drawer before leaving the page (the URL state does this naturally).

## Copy

| Key | English |
|---|---|
| `fixList.title` | Prices for your wallet |
| `fixList.caption` | Events that need a price |
| `fixList.captionAll` | All events |
| `fixList.sort.label` | Sorted by event value, largest first: the most money that moved in the event, which for a swap can be the other side. Each row shows the value of the movement it describes. |
| `fixList.showing` | Showing {shown} of {total} events |
| `fixList.beforeAfter.sentence` | Before: {before} events moved a token other than SOL, USDC or USDT. After Unpriced: {after} of them still need review. |
| `fixList.beforeAfter.howBody` | "Before" counts the events in this scan that moved at least one token other than SOL, USDC or USDT, the tokens a price list of major coins covers. "After" counts those of them whose main token movement is still marked Needs review; they are listed under the Needs review filter. Spam is not counted in either. |
| `koinlyFile.beforeAfter` | Your Koinly file listed {koinlyRows} missing prices. {fixed} of them now have a price. |
| `fixList.beforeAfter.how` | How this is counted |
| `fixList.filter.label` | Show evidence |
| `fixList.filter.all` | All |
| `koinlyFile.filter` | Only my Koinly errors |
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
| `fixList.empty.filterActive` | Filter on: {filter} |
| `fixList.empty.clearFilter` | Clear filter |
| `fixList.loading.currency` | Updating values to {fiat}… |
| `fixList.error.load` | Couldn't load the prices. |
| `fixList.error.retry` | Try again |
| `fixList.error.fxMissing` | No {fiat} rate for {count} events; shown in USD. |
| `fixList.banner.truncated.title` | = `coverage.history.truncated.title` (shared key, not a copy) |
| `fixList.next.heading` | Next steps (accessible name of the links list) |
| `fixList.next.export` | Export for your tax tool |
| `fixList.next.deadTokens` | Tokens that stopped trading (links to `/scan/[id]/dead?fiat=`) |
| `fx.label` | FX: hourly, CoinGecko |
| `attribution.text` | Data by CoinGecko API |

Row copy is a pattern: "Sold 7.8M tokens for 0.5543 SOL" uses the first row of
`tests/fixtures/coingecko/wallet-trades/pump-trader-recent.json`; other counts in this spec are
placeholders.

## Accessibility notes

- A real `<table>` at 768+ with `<caption>` and `scope="col"`; the sort is stated in words (owner decision 3). At
  375 the cards are a `<ul>` with the same content order; only one of the two is rendered.
- Receipt buttons have unique accessible names ("Receipt for the sale of 7.8M tokens").
- Row height 40 px on desktop with a 32 px receipt button; 44 px buttons on touch and at 375.
- Tier filter buttons expose `aria-pressed` and include the count in their name ("Your trade, 120").
- Value cells right-aligned with tabular figures; "—" always has hidden text "no price".
- Symbols are attacker-controlled: rendered as text only, never as HTML or links.
