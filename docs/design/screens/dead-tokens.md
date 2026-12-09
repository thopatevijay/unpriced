# Screen: dead tokens (list, record, print)

Routes `/scan/[id]/dead` (list) and `/scan/[id]/dead/[mint]` (record). Built in M3-02 from M3-01's
records. Language rules: [`../README.md`](../README.md) §8. Facts only.
Reached from the fix list's "Next steps" link "Tokens that stopped trading" (both placements, with the shown
`?fiat=`; BL-01 7543610484); the list's "Back to the fix list" link returns there.

## Purpose and five-second message

List: **these tokens in your wallet stopped trading, and here is the rule each one met.**
Record: **a dated, sourced record of when this token's market ended, ready to print.**

## Worked example (real recorded data)

THAD (Thad Castle), mint `H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1`, from
`tests/fixtures/coingecko/inactive-source/token-inactive.json`, `token-pools-inactive.json` and
`pool-ohlcv/dead-pool-day.json` (recorded 5 Dec 2026; `docs/evidence/coingecko-live.md` §5):
- last trade: 22 Apr 2024, 05:52:30 UTC (`last_trade_timestamp` 1713765150)
- money left in its markets now: $0.23 (token `total_reserve_in_usd`)
- one pool, THAD / SOL on Raydium, last trade at the same time
- 17 daily candles from 14 Mar 2024 to 22 Apr 2024; daily traded volume $934.12 on 14 Mar 2024 and
  $0.06 on 22 Apr 2024

Rule met: "No trades for {days} days" (and "Less than $100 left in all its markets").

## Layout

**List, 375 (base)**: H1 "Tokens that stopped trading" (serif 2xl), one-line rule explanation,
`CoverageBanner` if history is incomplete, then cards: symbol + shortened token address (copy),
the rule met with its icon, last trade date (local, with UTC), value held at the last trade in the
chosen fiat, "Open record". **768**: the same as a table (Token · Rule met · Last trade · Value at
last trade · Record). **1440**: table in the 72 rem container, with the rule explanation in a
right-hand note column (4/12).

**Record, 375**: title "Market record: {symbol}" (serif), token address in full (wraps, monospace),
the fixed line "Facts only. This is not tax advice.", then sections: Rule met · Last trade · Money
left now · Pools · Daily series (chart, then "Show as table") · Holders and flags · Sources. Print
button at the end. **768**: facts in a two-column `<dl>`; chart full width. **1440**: facts (7/12)
and chart (5/12) side by side; sources full width below.

**Print** (`@media print`): serif title; no header, nav, buttons or filters; links printed as URLs
after their text; the chart printed in ink beside the title, the series table under the facts; footer: scan id,
generation time (UTC), "Data by CoinGecko API", "Facts only. This is not tax advice.". Colour is not
needed to read anything. Size rule (owner decision 2026-12-07, M3-08):

- **One record fits one A4 page. That wins over font size.**
- Facts print at **≥ 11 pt**: Rule met, Last trade, Money left now, Pools, Holders and flags, the
  disclaimer and the footer (its attribution URL included).
- Supporting tables (the daily series table, Sources) may print smaller, **never below 7 pt**.
- Long series: the chart prints every day. The printed series table shows the most recent days that
  fit (21, measured on A4 with `scripts/spikes/m3-08-print-proof.ts` after M3-09, local time shown, sizes
  read from the PDF so a shrink-to-fit cannot pass), then a line naming
  how many days are shown, the total, and where the full table is (`deadTokens.print.seriesShown`).
  Nothing is aggregated or estimated. The full table is on the record's web page ("Show as table");
  the JSON export carries no CoinGecko series (organiser rule), so the line does not point there.
- Measured cases (`docs/evidence/m3-08/print-proof.json`): the 59-day and 340-day records, and a wallet with history
  before December 2022 (M3-GATE, BL-01 7505079694): the "History note" in the footer, the held amount and the value at
  the last trade "Not known", and a tokens/multi source naming 11 tokens. Each prints on one A4 page; the script fails
  if any does not. On paper, headings and fact lines keep the record's 1.15 line height (the screen's text classes
  carry looser ones).
- US Letter (18 mm shorter) may spill onto a second page: accepted (owner, 2026-12-07).
- "Data by CoinGecko API" prints on every page that shows data. A print-only line under the chart
  carries it on page 1, and the footer carries it too, so a Letter spill never leaves data without
  attribution (M3-08).

## Components

- `RuleMet`: icon `tier-inactive-source` (no trades) or `reason-no-market` (under $100) + the rule
  sentence. Both can show.
- `FactsTable` (`<dl>`): last trade time (local + UTC) and size; reserve now (total, and per pool);
  pools with status (inactive, bonding curve, graduated); top-10 holder share; security flags as
  CoinGecko reports them (named, never scored).
- `SeriesChart`: daily traded volume line (see README open question 3), single colour `--ink`, axis
  labels in the chosen fiat, one direct label at the last point; no gradient. Followed by a
  `<details>` "Show as table" with date and value columns. Fiat (BL-01 7524241395): volumes are stored
  in USD; each day is converted at the stored hourly rate at 00:00 UTC that day (the 2-hour rule), with
  the note `deadTokens.record.chart.fx`. The chart is one currency: while any day has no rate, the chart,
  table and print list stay in USD with `deadTokens.record.chart.fxGap`, and the page loads the missing
  day-start hours in the background (same re-read as the last-trade value). One day of data: one bar
  from the axis, a single date label, no direct label (the top axis tick names the value), and
  `deadTokens.record.chart.oneDay` in place of the "Days with no trades" note.
- `SourcesList`: each fact links to the CoinGecko endpoint it came from (path + params) and the
  public GeckoTerminal / CoinGecko page.
- `CoverageGap`: "CoinGecko had no data for {fact}." in place of any missing fact; never blank.
- `PrintButton` "Print or save as PDF" (`window.print()`).

## States

| State | What the user sees |
|---|---|
| loading | List: headings and rule line present, rows "Loading…". Record: section headings with "Loading…" values; the chart area reserves its height with the text "Loading daily series…". |
| empty | "No tokens in this wallet stopped trading." with the rule shown underneath so the result is checkable, and a link back to the fix list. |
| error | "Couldn't load the records. Try again." with retry. Unknown mint in the URL: "This scan has no record for this token." |
| partial | `record_coverage` gaps: the missing fact shows `CoverageGap` text. History not complete: the `CoverageBanner` stays on the list and its one-line summary prints in the record footer. |
| rates loading | A non-USD currency with hourly rates not yet stored: the currency status says "Updating values to {FIAT}…"; the last-trade value shows its FX-gap text and the chart stays in USD with `chart.fxGap` until the background load lands, then the page re-reads itself. |
| success | All facts present, chart and table, print ready. |

## Interactions and keyboard path

- List: Tab → currency select → banner link → each row's "Open record" link → footer.
- Record: Tab → token address copy → each source link → "Show as table" (`<details>`) → Print →
  footer. The chart itself is not focusable; its data is in the table.
- Print opens the browser dialog; nothing else changes on screen.

## Copy

| Key | English |
|---|---|
| `deadTokens.list.title` | Tokens that stopped trading |
| `deadTokens.list.intro` | A token is listed when it has had no regular trade for 30 days or more, or when less than $100 is left across all its markets. |
| `deadTokens.list.col.token` | Token |
| `deadTokens.list.col.rule` | Rule met |
| `deadTokens.list.col.lastTrade` | Last trade |
| `deadTokens.list.col.valueAtLast` | Value at last trade ({fiat}) |
| `deadTokens.list.open` | Open record |
| `deadTokens.rule.noTrades` | No trades for {days, plural, one {# day} other {# days}} |
| `deadTokens.rule.lowReserve` | Less than $100 left in all its markets |
| `deadTokens.record.title` | Market record: {symbol} |
| `deadTokens.record.section.rule` | Rule met |
| `deadTokens.record.section.lastTrade` | Last trade |
| `deadTokens.record.section.reserve` | Money left in its markets now |
| `deadTokens.record.section.pools` | Pools |
| `deadTokens.record.section.series` | Daily traded volume |
| `deadTokens.record.section.holders` | Holders and flags |
| `deadTokens.record.section.sources` | Sources |
| `deadTokens.record.pool.inactive` | Inactive |
| `deadTokens.record.pool.bondingCurve` | Bonding curve |
| `deadTokens.record.pool.graduated` | Graduated |
| `deadTokens.record.top10` | Top 10 holders hold {share} |
| `deadTokens.record.showTable` | Show as table |
| `deadTokens.record.chart.colVolume` | Traded volume ({fiat}) |
| `deadTokens.record.chart.fx` | Each day's volume × the hourly USD to {fiat} rate at 00:00 UTC that day (FX: hourly, CoinGecko). (non-USD only) |
| `deadTokens.record.chart.fxGap` | Some days in this series have no {fiat} rate stored yet, so the chart and table stay in US dollars until they load. |
| `deadTokens.record.chart.oneDay` | One day of trading data: the bar is that day's traded volume. |
| `deadTokens.record.gap` | CoinGecko had no data for {fact}. |
| `deadTokens.record.print` | Print or save as PDF |
| `deadTokens.print.footer` | Scan {scanId}, generated {time} UTC |
| `deadTokens.print.seriesShown` | This list shows the most recent {shown} of the {total} days in the series; the chart shows all {total}. The full table is on this record's web page, under "Show as table". (print only; when the series is longer than the printed list) |
| `deadTokens.empty` | No tokens in this wallet stopped trading. |
| `deadTokens.error.load` | Couldn't load the records. |
| `deadTokens.error.notFound` | This scan has no record for this token. |
| `common.disclaimer.factsOnly` | Facts only. This is not tax advice. |

## Accessibility notes

- The chart is an SVG with `role="img"` and an `aria-label` summarising first and last values and
  dates; the full data is in the table. No information is carried by colour.
- Dates use `<time datetime>`; the print view shows UTC first, the local time in brackets.
- The record's full token address wraps (`overflow-wrap: anywhere`) rather than truncating.
- Print: one record on one A4 page; facts at 11 pt or more, supporting tables (series, Sources) at
  7 pt or more (see Print above); links as text; page breaks avoided inside facts tables.
- The disclaimer is visible text near the title, not small print in a footer only.
