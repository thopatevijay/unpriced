# Unpriced design system

Every UI ticket builds to this folder (M1-05, M2-07, M3-02 to M3-06, M4-03) and passes
`ui-reviewer`. Screen specs are in [`screens/`](screens/). Tokens are in
[`src/app/styles/tokens.css`](../../src/app/styles/tokens.css), the Tailwind v4 mapping is in
[`src/app/styles/theme.css`](../../src/app/styles/theme.css), and [`specimen.html`](specimen.html)
shows the system on one static page (open it from disk; it is not a product route).

The `frontend-design` skill was loaded before the visual decisions below. The designer does not
approve this work; `ui-reviewer` judges it in a fresh context.

## 1. Users and the one job each came to do

| User | Device and context | Language | Skill | The one job |
|---|---|---|---|---|
| Self-custody trader with a tax tool full of errors | Laptop, 1280 to 1440 px, tax tool open in another tab, often near a filing deadline | English first; also Hindi, Portuguese, German, Indonesian, Nigerian English (PROJECT.md §2 countries) | Knows wallets and swaps; does not know how a tax tool prices a trade | Turn "Missing market price" rows into prices the tax tool accepts, with proof for each one |
| Casual holder with no tax tool | Phone, 375 px, a wallet app open, short sessions | Same spread | New to crypto beyond buying a few tokens | Find out what each trade was worth and which tokens stopped trading, in plain words, and keep a record |
| Hackathon judge | Laptop, three minutes, scoring five criteria | English | Expert in crypto, zero time | Understand the product from the first screen, run one real wallet, open one receipt and see CoinGecko data driving it |
| Later: crypto accountant | Desktop, many wallets | English | Expert in tax, not in Solana | Check evidence fast; out of scope for launch screens, but the receipt format serves them |

The judge sets the bar for the first screen: it states what the product does, what it reads and what
it does not do, before any scroll, at 1440 and at 375.

## 2. Direction: the receipt

The subject is evidence for money. Its vernacular is the paper an accountant trusts: a receipt with
an itemised line, a ledger with a ruled total, a filed record that prints cleanly. Unpriced borrows
from that and nothing else.

- **Palette.** A cool ledger-paper page (`--page #f1f4f2`), white sheets (`--surface`), green-black
  ink (`--ink #17211e`) and one brand colour, ledger green (`--primary #1f5641`), used for actions and
  links only. Blue, purple, warm neutral and orange are reserved for evidence (section 5) so that a
  colour on screen always means something about a price.
- **Type.** System sans for reading (fast, and every script our users read is covered without a font
  download: LCP budget 1.5 s); a system book serif (Iowan, Charter, Cambria) for page titles and the
  printed record, where the page is a document; monospace only for addresses, signatures and hashes,
  where telling `l`, `1` and `I` apart is the point. All figures are tabular (`font-variant-numeric:
  tabular-nums`) so columns of values align.
- **The one bold element: the receipt drawer.** It is a sheet with a perforated top edge, itemised
  lines (your transaction, the reference price, the unit price) and a total under an accounting
  double rule. Everything around it stays quiet: no gradients, no illustrations, no decorative
  motion, no card grids. The same double rule marks every total in the product.
- **Layout.** Left-aligned, one reading column of at most 68 characters for prose; data gets the full
  content width (72 rem). Banners sit directly under the page title, never in a toast.

Reviewed against the brief before building: the first plan used a warm off-white page and a serif
for all headings, which is the generic "editorial" default; the page moved to a cool green-grey
ledger tint and the serif was limited to page titles and the printed record. A plan for a
near-black primary button was dropped for ledger green, which ties actions to the product's subject.

## 3. Principles, applied

1. **Evidence over decoration.** Every price, tier badge and coverage banner opens its reason: a
   badge opens the receipt, a banner opens the coverage detail, a count filters the list to its rows.
2. **Status is never colour alone.** Tiers, reasons, banners and scan states each have an icon with a
   distinct shape, a text label and a colour. The palette passes simulated protan, deutan and tritan
   vision (section 6).
3. **Calm density.** The fix list carries many rows on one screen: 44 px rows on touch, 40 px on
   desktop, one hairline between rows, no zebra stripes, numbers right-aligned in tabular figures.
4. **Honest copy.** Only measured facts; coverage gaps are shown, never hidden; no tax outcomes
   (section 4).
5. **Live, not refresh.** Scan progress shows named states and real counters ("Reading transactions:
   {read} of {total}"). There is no spinner without a sentence next to it saying what is happening.
6. **Every state designed.** Each screen spec defines loading, empty, error, partial and success, plus
   `waiting_for_data` for scans and offline where the screen polls or signs.
7. **Every script renders.** System font stacks include Devanagari and full Latin diacritics; line
   heights leave room for stacked marks; long strings truncate safely (section 10).
8. **WCAG 2.2 AA.** Contrast pairs are checked in light and dark (section 13); focus is always
   visible; every flow has a keyboard path; touch targets are 44 px on mobile.
9. **No template look.** No hero gradient, no emoji, no stock illustration, no lorem ipsum, no
   ALL-CAPS eyebrow labels. Sample numbers are labelled as samples.

## 4. Copy rules

**Voice.** Plain verbs, sentence case, second person for the user's things ("your trade"), no
exclamation marks. Errors say what happened and what to do next; they do not apologise. A button
names its result ("Scan wallet", "Download CSV", "Sign batch 1 of 3"), and the same verb appears in
the confirmation ("Scan started", "Batch 1 signed").

**Plain language, no jargon.** Use the right-hand word in the UI; the left-hand term may appear only
inside the receipt's technical details.

| System term | UI word |
|---|---|
| leg | token movement |
| event | transaction (or "event" when one transaction has several) |
| own fill | your trade |
| OHLCV / candle | pool price at that time |
| reserve / liquidity | money left in its markets |
| mint | token address |
| signature | transaction ID |
| rent / lamports | the SOL deposit held by an account (lamports only in the cleanup detail column) |
| cost basis, proceeds | only inside the CoinTracker checklist, where CoinTracker uses those words |

**No tax advice and no tax-outcome claims.** Unpriced states prices, amounts, dates and market facts.
It never says what a fact means for anyone's taxes: no statements about what a user may subtract,
report, owe or claim, no "worthless", no "write off", no "negligible value", and no country rules.
Where a user might expect one, the fixed line is: "Facts only. This is not tax advice."
(`common.disclaimer.factsOnly`).

**Claims discipline.** Show only numbers that come from the user's scan, from CoinGecko or from
Solana. Accuracy and coverage figures in product copy come from `docs/evidence/`. Sample values in
specs and the specimen are labelled "Sample values for layout" or cite the fixture they came from.
A gap is always stated with its size ("14 transactions before December 2022"), never smoothed over.

## 5. Evidence tier vocabulary

Every price carries one tier (docs/architecture.md §2, ADR 0005). The badge is icon + label on the
tier's tint; the receipt also shows the tier ID (`own_fill`) for traceability. Colour groups tiers
into four families; the icon shape tells the eight apart.

| Tier | Icon (shape) | Label | Colour tokens | Plain explanation (`tier.<id>.explain`) |
|---|---|---|---|---|
| `own_fill` | `tier-own-fill`: solid disc | Your trade | `--tier-own-fill-fg` / `-bg` / `-line` (blue, own trade) | Priced from your own swap: the exact amounts you traded, times the USD price CoinGecko recorded for that same trade. |
| `own_fill_candle_ref` | `tier-own-fill-candle-ref`: half-filled disc | Your trade, pool price | `--tier-own-fill-candle-ref-fg` / `-bg` / `-line` (blue) | Priced from your own swap's exact amounts, times the SOL/USDC pool price at that second or minute. CoinGecko had no record of the trade itself. |
| `implied_fill` | `tier-implied-fill`: two opposed arrows | Your swap ratio | `--tier-implied-fill-fg` / `-bg` / `-line` (blue) | One side of your swap was priced first from CoinGecko data, then your exact swap ratio priced the other side. |
| `stable_reference` | `tier-stable-reference`: circle with two bars (=) | CoinGecko coin price | `--tier-stable-reference-fg` / `-bg` / `-line` (purple, market reference) | USDC and USDT, and SOL when no SOL/USDC pool price covers the time (before May 2026), are priced from CoinGecko's own price for the coin, at the last hourly price at or before this transaction. (ADR 0014, ADR 0015) |
| `same_block` | `tier-same-block`: square split in four | Same-block trades | `--tier-same-block-fg` / `-bg` / `-line` (purple, market reference) | Priced from other trades in the same pool, in the same block or within one minute. CoinGecko holds these trades from 1 May 2026 onward. |
| `candle` | `tier-candle`: candlestick | Pool price | `--tier-candle-fg` / `-bg` / `-line` (purple) | Priced from the pool's price at the time of the event. Used for airdrops, transfers in and other events with no swap of your own. |
| `inactive_source` | `tier-inactive-source`: clock face | Last market price | `--tier-inactive-source-fg` / `-bg` / `-line` (warm neutral, stale) | The token had stopped trading before this event. This is its last market price, {days} days before. |
| `needs_review` | `tier-needs-review`: dashed circle with a question mark | Needs review | `--tier-needs-review-fg` / `-bg` / `-line` (orange) | No reliable price was found, and none was guessed. The reason says why. |

The `same_block` sentence about 1 May 2026 is a measured fact (`docs/evidence/coingecko-live.md` §3);
if M2 finds the floor moves, the copy changes with it.

### `needs_review` reasons

Each reason appears as a text label after the `needs_review` badge and as a group heading in the fix
list. Reason icons are 16 px, drawn in `--tier-needs-review-fg`.

| Reason | Icon (shape) | Label (`reviewReason.<id>.label`) | Colour token | Plain explanation (`reviewReason.<id>.explain`) |
|---|---|---|---|---|
| `multi_asset` | `reason-multi-asset`: three overlapping circles | Several tokens at once | `--tier-needs-review-fg` | This transaction moved several tokens together, so an exact price for each one can't be read from it. |
| `scaled_token` | `reason-scaled-token`: a multiplication sign in a square | Amount that changes over time | `--tier-needs-review-fg` | This token's displayed amount is scaled by its issuer over time, and the scale in force at this moment couldn't be confirmed. |
| `budget` | `reason-budget`: a full gauge | Scan limit reached | `--tier-needs-review-fg` | The scan used its full allowance of market-data requests before it reached this event. Scan again later to price it. |
| `no_market` | `reason-no-market`: a circle with a slash | No market found | `--tier-needs-review-fg` | No CoinGecko trade, pool price or token price for this token at this time was found in the data this scan fetched. |
| `history_gap` | `reason-history-gap`: a line with a break | Missing history | `--tier-needs-review-fg` | Part of this wallet's history couldn't be read, so this event's amounts can't be confirmed. |
| any other code | `tier-needs-review` | Needs review | `--tier-needs-review-fg` | No reliable price for this event. Reason code: {code}. |

The architecture lists the reasons as an open set ("…"). The fallback row keeps the UI honest when a
new code ships before its copy: the raw code is shown, never hidden. A new reason gets a row here and
keys in `messages/en.json` in the same PR that adds it.

## 6. Colour-blind safety: how the palette was chosen

- Hues come from the Okabe-Ito set, built for colour-vision deficiency: blue (own trade), reddish
  purple (market reference), orange (needs review), plus a warm neutral (stale). Blue against orange
  is the pair that survives all three deficiency types best, so it separates the strongest evidence
  from "needs review".
- Seven categories cannot be told apart by hue alone for every viewer, so colour encodes only the
  four families and the icon encodes the tier. Every badge carries its label.
- Checked by simulation (Machado et al. 2009 matrices at full severity, in linear RGB; distance as
  CIE76 ΔE in CIELAB). Smallest distance between any two family text colours:

  | Theme | Normal | Protan | Deutan | Tritan |
  |---|---|---|---|---|
  | Light | 48.8 | 16.6 | 20.3 | 19.0 |
  | Dark | 32.9 | 15.9 | 16.6 | 15.7 |

  Badge tints (`-bg`) are pale by design and sit as close as ΔE 2.7 under protan in light mode; the
  tint is never the signal, the icon and label are.

## 7. Coverage language

### `history_coverage` banner

Shown under the page title on the scan, fix list and export screens (and summarised in the print
footer of records). Component: `CoverageBanner`. Role `status`; it is not dismissible while the
condition holds, but collapses to one line after the first view (state kept per scan in session
storage).

| State | Icon | Tokens | Title (`coverage.history.<state>.title`) | Body (`coverage.history.<state>.body`) |
|---|---|---|---|---|
| `complete` | `status-success`: check in a circle | `--success-*` | Full history read | All {count} transactions in this wallet were read. |
| `pre_2022_gap` | `status-warning`: exclamation in a triangle | `--warning-*` | History before December 2022 may be incomplete | This wallet was active before December 2022. Solana's records from that time don't always link token accounts to their owner, so some older token movements may be missing ({count} transactions before then). Token movements from December 2022 on are read in full. |
| `truncated` | `status-cut`: a line ending at a bar | `--warning-*` | Only part of this wallet's history was read | Depends on the reason, see below. Every export from this scan carries the same note. |

`truncated(reason)` bodies (`coverage.history.truncated.<reason>`):

| Reason | Body |
|---|---|
| `tx_cap` | This wallet has more than {cap} transactions. The newest {cap} were read, back to {date}. Earlier transactions are not in this report or its exports. |
| `read_failed` | Some transactions couldn't be read after several tries: {ranges}. They are not in this report or its exports. |
| any other | Part of this wallet's history wasn't read (reason code: {code}). |

The `pre_2022_gap` rule is the one measured in `docs/evidence/helius-gtfa.md` §4 (slot 111,491,819).
The reason codes `tx_cap` and `read_failed` are proposals; M1-03 owns the enum (open question 1).

### `pricing_coverage` summary

Component: `PricingCoverageSummary`, on the fix list and the export screen. It is a neutral
`--info-bg` panel, because coverage is information, not an alarm.

- Line 1 (`coverage.pricing.summary`): "{priced} of {total} token movements have a price."
- Line 2 (`coverage.pricing.needsReview`), only when non-zero: "{count} need review:" followed by one
  chip per reason (reason icon + label + count). Each chip filters the list to that reason.
- When `total` is 0: "No token movements to price in this wallet." (`coverage.pricing.empty`).
- The counts are the scan's own `pricing_coverage`; the panel never rounds them to percentages.

## 8. Dead-token language

The rule, in plain words (`deadTokens.rule.*`): a token is listed when **it has had no regular trade
for 30 days or more** ("No trades for {days} days"), **or less than $100 is left across all of its
markets** ("Less than $100 left in all its markets"). "Regular" excludes trades CoinGecko flags as
anomalous. The record states what happened and when:

- last trade (time in the user's zone and UTC, and size),
- money left in its markets now, per pool and in total,
- each pool's status (inactive, bonding curve, graduated),
- the daily series the chart draws, with a table alternative,
- top-10 holder share and security flags, as CoinGecko reports them.

Never: a judgement of the token or its holders, a word about tax results, or a suggestion of what
to do with the record. The list title is "Tokens that stopped trading"; "dead" is used only in the
rule's name in technical details. Every record carries "Facts only. This is not tax advice." and
"Data by CoinGecko API".

## 9. Global rules

### "FX: hourly, CoinGecko"
- Component `FxLabel`. Shown next to the currency switch and next to every fiat value cluster that
  was converted from USD (the fix list header, the receipt's value block, export screens, records).
- Hidden when the chosen currency is USD (nothing was converted).
- The label links to a short explanation (`fx.explain`): "Prices are stored in US dollars. Other
  currencies use CoinGecko's hourly exchange rate for the hour of each event."

### "Data by CoinGecko API"
- Component `Attribution`: the text "Data by CoinGecko API", linked to
  `https://www.coingecko.com/en/api`, in `--ink-muted` at `--type-sm`.
- Placement: the global footer of every page; the footer of the receipt drawer; the footer of each
  printed record; every export screen next to the download; inside every export file (Koinly `Source`
  column, Awaken `Notes`, file name for KoinX, generic CSV and JSON fields).
- Never hidden behind a toggle, never below a fold that requires a scroll inside a drawer: the drawer
  footer is sticky.

### Numbers (`src/app/lib/format.ts`, M3-06)
- Fiat values: `Intl.NumberFormat(locale, { style: 'currency', currency })`, two fraction digits for
  totals (`$30.99`), grouped per locale (`₹1,23,456.78` in `en-IN`).
- Unit prices under 1 in the fiat: four significant digits (`$0.000003964`), never scientific
  notation in the UI; the full stored value is in the receipt.
- Token amounts: built from the raw u64 string and decimals with bigint arithmetic; the list shows
  compact notation (`7.8M`), the receipt shows the exact amount (`7,818,946.429966`).
- Counts: grouped integers (`8,622`). Percentages only where the denominator is shown next to them.
- Negative values use the locale's minus sign; direction is shown with words and icons ("Sold",
  "Received"), never by red or green alone.

### Dates and time zones
- Lists show the date and time in the user's zone with the zone name: "5 Dec 2026, 16:04 IST".
- Receipts, records and anything a tax tool will match show both, to the second: "5 Dec 2026,
  16:04:22 IST (10:34:22 UTC)". Exports are UTC only, as the tools require.
- Machine-readable `<time datetime="2026-12-05T10:34:22Z">` on every timestamp.
- Relative time ("updated 4 s ago") only for live progress, never for event times.

### i18n key naming
- Keys are `namespace.region.element[.variant]`, camelCase segments, at most four levels:
  `fixList.banner.truncated.title`, `receipt.section.yourTransaction.heading`.
- Namespaces: one per screen (`start`, `scanProgress`, `fixList`, `receipt`, `deadTokens`, `export`,
  `cleanup`) and shared ones (`common`, `tier`, `reviewReason`, `coverage`, `scanState`, `fx`,
  `attribution`, `error`).
- Messages use ICU syntax with named values and plurals (`{count, plural, one {# transaction} other
  {# transactions}}`). Never build sentences by joining strings; never put numbers or dates into a
  message pre-formatted, pass them as values.
- Shared vocabulary lives once: a screen uses `tier.own_fill.label`, never its own copy of it. Tier
  and reason keys use the code ID as the segment (`tier.own_fill.label`, `reviewReason.no_market.explain`).
- Error keys follow the API's `{code}`: `error.<code>.title`, `error.<code>.body`.

### Long strings, scripts and untrusted metadata
- Token names and symbols are attacker-controlled. Show the sanitised symbol (M2-07's
  `src/core/ledger/symbol.ts`), capped at 12 characters with an end ellipsis, and always show the
  token address next to it on focus or hover and in full in the receipt.
- Addresses, transaction IDs and hashes truncate in the middle: first 6 and last 6 characters
  (`5EAsWQ…3Lpump`), in `--face-code`, with a copy button whose accessible name says what it copies
  ("Copy token address"). The full value is in the receipt and in exports.
- Names truncate at the end with `text-overflow: ellipsis` on one line; the full text is available in
  the receipt. Prose never truncates; it wraps (`overflow-wrap: anywhere` for unbroken strings).
- Scripts: body and display stacks include Devanagari (Noto Sans Devanagari, Nirmala UI, Kohinoor
  Devanagari) and full Latin diacritics. Line heights are at least 1.375 for body sizes so stacked
  marks (Nguyễn) and Devanagari matras do not clip. Do not set `letter-spacing` on Devanagari.
  `lang` is set on any element whose language differs from the page.

## 10. Shared scan-state words

Used by scan progress, the fix list header and the API error mapping (`scanState.<state>`).

| State | Icon | Label | Sentence |
|---|---|---|---|
| `queued` | `state-queued`: three dots in a row | Waiting to start | Your scan is in line and will start in a moment. |
| `reading` | `state-reading`: page with lines | Reading transactions | Reading this wallet's transactions from Solana. |
| `pricing` | `state-pricing`: price tag | Finding prices | Matching each token movement with CoinGecko market data. |
| `recording` | `state-recording`: folder | Writing records | Writing records for tokens that stopped trading. |
| `complete` | `status-success` | Done | Every step finished. |
| `partial` | `status-warning` | Done, with gaps | Every step finished. CoinGecko did not answer for some token records; each record names what is missing. |
| `waiting_for_data` | `state-paused`: two bars | Paused, will continue | A data source is busy. The scan will continue from where it stopped; nothing is lost. |
| `failed` | `status-error`: cross in a circle | Stopped | The scan stopped after several tries. What was read is kept, and the gaps are marked. |

## 11. Accessibility

- WCAG 2.2 AA is the floor. Contrast pairs are listed in `tokens.css` and checked in both themes by
  `scripts/check-contrast.mjs` (section 13).
- Focus: a 2 px `--focus-ring` outline with a 2 px offset on every interactive element, never
  removed. Focused elements are never hidden under the sticky header or drawer footer (2.4.11):
  `scroll-margin` equals the sticky height.
- Targets: 44 × 44 px minimum on touch and below 768 px (`--target-min`); dense desktop table actions
  may use 32 px (`--target-dense`), which grows back to 44 px on `pointer: coarse`.
- Keyboard: every flow in the specs lists its tab order. Drawers trap focus, close on Escape, and
  return focus to the row that opened them.
- Live regions: progress announces state changes and every 25% of counters, not every poll
  (`aria-live="polite"`); errors use `role="alert"` once.
- Motion: durations come from `--motion-*`; with `prefers-reduced-motion: reduce` they are 0 and the
  drawer appears without sliding. No motion repeats on its own.
- Tables have a `<caption>`, `scope` on headers, and sortable headers expose `aria-sort`.
- Charts (dead-token record) have a data table alternative and do not rely on colour.
- Language: `<html lang>` follows the locale; mixed-language strings get their own `lang`.
- Print: records print at 100% with links written out, no colour needed to read status.

## 12. Tokens and Tailwind names

Import order in `globals.css`: `@import "tailwindcss"; @import "./styles/tokens.css"; @import
"./styles/theme.css";`. Dark mode is `data-theme="dark"` on `<html>`, set before first paint from
`prefers-color-scheme` (and later a user toggle). No `dark:` variants for colour. Tailwind's default
palette is cleared, so only token colours compile.

| Purpose | CSS token | Tailwind utility |
|---|---|---|
| Page, sheet, sunken well | `--page`, `--surface`, `--surface-sunken` | `bg-page`, `bg-surface`, `bg-sunken` |
| Text, muted text | `--ink`, `--ink-muted` | `text-ink`, `text-ink-muted` |
| Hairline, control border | `--line`, `--line-strong` | `border-line`, `border-line-strong` |
| Link, focus ring | `--link`, `--focus-ring` | `text-link`, `outline-focus` / `ring-focus` |
| Primary button | `--primary`, `--primary-hover`, `--on-primary` | `bg-primary`, `hover:bg-primary-hover`, `text-on-primary` |
| Secondary button | `--secondary-bg` + `--ink` + `--line-strong` | `bg-secondary text-ink border-line-strong` |
| Tier badge | `--tier-<tier>-fg`, `-bg`, `-line` | `text-tier-<tier>`, `bg-tier-<tier>-bg`, `border-tier-<tier>-line` (tier in kebab case: `own-fill`, `own-fill-candle-ref`, `implied-fill`, `same-block`, `candle`, `inactive-source`, `needs-review`) |
| Status | `--success-fg/-bg/-border`, `--warning-*`, `--error-*`, `--info-bg/-border` | `text-success bg-success-bg border-success-line`, same for `warning`, `error`; `bg-info-bg border-info-line` |
| Drawer scrim | `--scrim` | `bg-scrim` |
| Fonts | `--face-body`, `--face-display`, `--face-code` | `font-sans`, `font-serif`, `font-mono` |
| Type scale | `--type-xs` … `--type-3xl` (+ `-lh`) | `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`, `text-3xl` |
| Space (4 px steps) | `--space-unit`, `--space-1` … `--space-16` | `p-1` … `p-16` (Tailwind's multiplier on `--space-unit`) |
| Targets | `--target-min`, `--target-dense` | `min-h-target`, `min-w-target`, `min-h-target-dense` |
| Widths | `--content-max`, `--drawer-width`, `--measure` | `max-w-content`, `w-drawer`, `max-w-measure` |
| Corners | `--corner-xs/sm/md/lg/pill` | `rounded-xs` (tag), `rounded-sm` (control), `rounded-md` (banner, table), `rounded-lg` (drawer), `rounded-full` |
| Elevation | `--elevation-1/2/3` | `shadow-1`, `shadow-2`, `shadow-drawer` |
| Motion | `--motion-fast/base/slow`, `--motion-ease`, `--motion-ease-exit` | `duration-(--motion-base)`, `ease-standard`, `ease-exit` |

Type roles: page title `font-serif text-3xl` (375: `text-2xl`); section heading `font-sans text-lg
font-semibold`; body `text-base`; table and secondary text `text-sm`; captions and the attribution
`text-sm text-ink-muted` (never `text-xs` for sentences; `text-xs` is for badge counts only).

Breakpoints are Tailwind's defaults. The specs describe three reference widths: **375** (base, no
prefix), **768** (`md:`) and **1440** (`lg:` from 1024 px up; 1440 is where the screenshots are
taken).

Shared components (names for builders): `TierBadge`, `ReasonChip`, `CoverageBanner`,
`PricingCoverageSummary`, `FxLabel`, `Attribution`, `MoneyValue`, `TokenAmount`, `Address` (middle
truncation + copy), `Timestamp` (local + UTC), `ScanStateLine`, `ProgressCounter`, `EmptyState`,
`ErrorState`, `ReceiptDrawer`.

## 13. Contrast pairs

Computed with the WCAG 2.x relative-luminance formula from the hex values in `tokens.css`. Text and
tier pairs need 4.5:1; borders that carry state, the button edge and the focus ring need 3:1.

<!-- contrast-table -->
| Pair | Min | Light | Dark |
|---|---|---|---|
| `--ink` on `--page` | 4.5 | 14.90 | 14.45 |
| `--ink` on `--surface` | 4.5 | 16.50 | 12.97 |
| `--ink` on `--surface-sunken` | 4.5 | 13.68 | 15.26 |
| `--ink-muted` on `--page` | 4.5 | 6.83 | 7.79 |
| `--ink-muted` on `--surface` | 4.5 | 7.56 | 7.00 |
| `--ink-muted` on `--surface-sunken` | 4.5 | 6.27 | 8.23 |
| `--link` on `--page` | 4.5 | 7.69 | 10.09 |
| `--link` on `--surface` | 4.5 | 8.52 | 9.06 |
| `--link` on `--surface-sunken` | 4.5 | 7.06 | 10.65 |
| `--focus-ring` on `--page` | 3 | 6.39 | 8.15 |
| `--focus-ring` on `--surface` | 3 | 7.08 | 7.32 |
| `--focus-ring` on `--surface-sunken` | 3 | 5.87 | 8.61 |
| `--line-strong` on `--surface` | 3 | 4.35 | 4.42 |
| `--line-strong` on `--page` | 3 | 3.93 | 4.92 |
| `--on-primary` on `--primary` | 4.5 | 8.52 | 9.50 |
| `--on-primary` on `--primary-hover` | 4.5 | 11.17 | 11.08 |
| `--primary` on `--page` | 3 | 7.69 | 10.09 |
| `--primary` on `--surface` | 3 | 8.52 | 9.06 |
| `--ink` on `--secondary-bg` | 4.5 | 16.50 | 12.97 |
| `--tier-own-fill-fg` on `--tier-own-fill-bg` | 4.5 | 5.92 | 5.96 |
| `--tier-own-fill-fg` on `--surface` | 4.5 | 6.97 | 7.08 |
| `--tier-own-fill-fg` on `--page` | 4.5 | 6.30 | 7.89 |
| `--tier-own-fill-candle-ref-fg` on `--tier-own-fill-candle-ref-bg` | 4.5 | 5.92 | 5.96 |
| `--tier-own-fill-candle-ref-fg` on `--surface` | 4.5 | 6.97 | 7.08 |
| `--tier-own-fill-candle-ref-fg` on `--page` | 4.5 | 6.30 | 7.89 |
| `--tier-implied-fill-fg` on `--tier-implied-fill-bg` | 4.5 | 5.92 | 5.96 |
| `--tier-implied-fill-fg` on `--surface` | 4.5 | 6.97 | 7.08 |
| `--tier-implied-fill-fg` on `--page` | 4.5 | 6.30 | 7.89 |
| `--tier-same-block-fg` on `--tier-same-block-bg` | 4.5 | 6.44 | 8.96 |
| `--tier-same-block-fg` on `--surface` | 4.5 | 7.78 | 9.55 |
| `--tier-same-block-fg` on `--page` | 4.5 | 7.02 | 10.64 |
| `--tier-candle-fg` on `--tier-candle-bg` | 4.5 | 6.44 | 8.96 |
| `--tier-candle-fg` on `--surface` | 4.5 | 7.78 | 9.55 |
| `--tier-candle-fg` on `--page` | 4.5 | 7.02 | 10.64 |
| `--tier-stable-reference-fg` on `--tier-stable-reference-bg` | 4.5 | 6.44 | 8.96 |
| `--tier-stable-reference-fg` on `--surface` | 4.5 | 7.78 | 9.55 |
| `--tier-stable-reference-fg` on `--page` | 4.5 | 7.02 | 10.64 |
| `--tier-inactive-source-fg` on `--tier-inactive-source-bg` | 4.5 | 6.11 | 7.45 |
| `--tier-inactive-source-fg` on `--surface` | 4.5 | 7.47 | 9.18 |
| `--tier-inactive-source-fg` on `--page` | 4.5 | 6.74 | 10.23 |
| `--tier-needs-review-fg` on `--tier-needs-review-bg` | 4.5 | 5.70 | 7.24 |
| `--tier-needs-review-fg` on `--surface` | 4.5 | 6.67 | 8.39 |
| `--tier-needs-review-fg` on `--page` | 4.5 | 6.02 | 9.35 |
| `--success-fg` on `--success-bg` | 4.5 | 5.53 | 7.62 |
| `--success-fg` on `--surface` | 4.5 | 6.43 | 9.06 |
| `--ink` on `--success-bg` | 4.5 | 14.20 | 10.92 |
| `--success-border` on `--success-bg` | 3 | 3.57 | 4.01 |
| `--warning-fg` on `--warning-bg` | 4.5 | 7.07 | 8.36 |
| `--warning-fg` on `--surface` | 4.5 | 7.87 | 9.65 |
| `--ink` on `--warning-bg` | 4.5 | 14.83 | 11.24 |
| `--warning-border` on `--warning-bg` | 3 | 3.65 | 3.95 |
| `--error-fg` on `--error-bg` | 4.5 | 6.04 | 8.16 |
| `--error-fg` on `--surface` | 4.5 | 7.19 | 8.79 |
| `--error-fg` on `--page` | 4.5 | 6.49 | 9.79 |
| `--ink` on `--error-bg` | 4.5 | 13.87 | 12.04 |
| `--error-border` on `--error-bg` | 3 | 4.09 | 4.38 |
| `--error-border` on `--surface` | 3 | 4.86 | 4.72 |
| `--ink` on `--info-bg` | 4.5 | 13.68 | 15.26 |
| `--info-border` on `--info-bg` | 3 | 3.61 | 5.20 |
| `--link` on `--info-bg` | 4.5 | 7.06 | 10.65 |
| `--link` on `--warning-bg` | 4.5 | 7.65 | 7.85 |

## 14. Where the numbers in this folder come from

- `docs/evidence/coingecko-live.md` and `tests/fixtures/coingecko/`: the sample receipt (a sell of
  7,818,946.429966 tokens for 0.55431278 SOL, `wallet-trades/pump-trader-recent.json`, first row),
  the THAD record (`inactive-source/token-inactive.json`, `inactive-source/token-pools-inactive.json`,
  `pool-ohlcv/dead-pool-day.json`), and the 1 May 2026 `same_block` floor.
- `docs/evidence/helius-gtfa.md`: 8,622 transactions (large wallet), 208 (pump.fun trader), 14
  transactions before slot 111,491,819 (pre-Dec-2022 wallet).
- `docs/evidence/koinly-custom-prices.md`: Koinly's 14 missing-price rows for the 208-transaction
  wallet, the "previous rate" matching rule, the force-update step and the duplicate-date rejection.
- Everything else is labelled "Sample values for layout" where it appears.

## 15. Open questions

1. `truncated(reason)` codes: `tx_cap` and `read_failed` are proposed here; M1-03 owns the enum and
   the cap value (architecture §1 says 20,000 supported).
2. ~~The fix list's "before" count needs one definition.~~ Decided in M2-07: without a Koinly file,
   "before" is this scan's non-spam events that moved a token other than SOL, USDC or USDT, and
   "after" is those of them whose main token movement is still `needs_review`; the copy names that definition
   (`screens/fix-list.md`, BeforeAfter). With a Koinly file, M3-05 uses the user's own missing-price rows.
3. Dead-token "liquidity series": CoinGecko gives reserve now and daily OHLCV volume
   (`pool-ohlcv/dead-pool-day.json`); a historical reserve series was not found in M0-04. The record
   spec charts daily traded volume and states reserve now, and calls it that, until M3-01 confirms a
   reserve history source.
4. The `multi_asset` explanation assumes it means "several tokens moved together with no single exact
   ratio". M2's pricing engine should confirm the wording matches the rule.
