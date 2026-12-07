# Screen: receipt drawer

A client island over the fix list, opened from a row; URL `?receipt=<legId>` so it can be shared.
Built in M2-07. This is the product's one bold element (README §2): an itemised receipt with a
perforated top edge and a double-ruled total. The shell is drawn in
[`../specimen.html`](../specimen.html#receipt).

## Purpose and five-second message

**Here is exactly where this number came from: your own transaction, the price at that second, and
the CoinGecko record it was matched to, with links anyone can check.**

## Layout

**375 (base)**: a full-screen sheet sliding up (fades in with reduced motion). Sticky header (title,
tier badge, close button 44 px) and sticky footer (attribution, FX label, "Copy link"). Body scrolls.
Items are label-left, value-right rows; long values wrap under the label.

**768 (`md:`)**: a side sheet from the right, `--drawer-width` (34 rem), full height, over a
`--scrim`. The list behind is inert.

**1440 (`lg:` from 1024)**: same side sheet; the scrim is lighter (the table stays readable behind);
the sheet has `--elevation-3`.

Order of sections, top to bottom (all widths):
```
╭╮╭╮╭╮╭╮╭╮╭╮  perforated edge
Receipt                           [×]
[badge Your trade] own_fill
── Your transaction ──
7.8M tokens for 0.5543 SOL          (headline, the copy pattern)
Sold            7,818,946.429966 tokens
Received        0.55431278 SOL
Time            5 Dec 2026, 16:04:22 IST (10:34:22 UTC)
Transaction ID  3NeYBq…bVEjg8  [copy] [Solscan ↗]
Token address   5EAsWQ…3Lpump  [copy]
── Reference price at that second ──
SOL price       $55.909373
Your rate       0.00000007089 SOL per token
Unit price      $0.000003964 per token
═══════════════════════════════════  double rule
Value                         $30.99
── Why this evidence ──
[badge] plain explanation (tier.<id>.explain)
── Matched CoinGecko trade ──
Request   GET /onchain/networks/solana/wallets/{wallet}/trades?per_page=300
Pool      61hur8…8eudAp (pump-fun)   Block 477,745,028
Trade time 2026-12-05 10:34:22 UTC   Fetched 5 Dec 2026
Response hash  sha256 …
Links: Pool on GeckoTerminal ↗ · CoinGecko coin page ↗ · Transaction on Solscan ↗
footer: Data by CoinGecko API · FX: hourly, CoinGecko · [Copy link]
```
The values above are the first row of `tests/fixtures/coingecko/wallet-trades/pump-trader-recent.json`
(recorded 5 Dec 2026), with unit price and value computed from it (0.55431278 ÷ 7,818,946.429966 ×
55.909373 = $0.000003964 per token; × 7,818,946.429966 = $30.99). In the product the amounts come
from the user's own transaction (Helius ledger). The local-time example assumes IST. "1.2M tokens for
0.48 SOL" in the ticket and storyboard is a copy pattern, not a measured value.

## Components and tier variants

- `ReceiptHeader`: title "Receipt", `TierBadge`, the tier ID in monospace, close button.
- `YourTransaction`: headline from `receipt.headline.<kind>`; exact amounts from raw + decimals;
  `Timestamp` (local + UTC to the second); `Address` rows with copy; explorer link.
- `ReferencePrice`: rows depend on the tier; ends with the `Total` (double rule) in the chosen fiat.
  When the fiat is not USD, the USD value is shown under it in `--ink-muted` with `FxLabel`.
- `WhyThisEvidence`: badge + `tier.<id>.explain`.
- `SourceRecord`: endpoint path and params exactly as requested (never a key; the path's wallet is
  middle-truncated with a copy button), pool, DEX, block, candle time, `fetched_at`, response hash.
- `PublicLinks`: GeckoTerminal pool page, CoinGecko coin page (only when CoinGecko lists the token),
  Solana explorer for the transaction. External-link icon and "(opens in a new tab)" hidden text.

| Tier | Reference section shows | Source section shows |
|---|---|---|
| `own_fill` | reference asset price in the matched trade, your rate, unit price | matched CoinGecko trade (endpoint, pool, block, time) |
| `own_fill_candle_ref` | SOL/USDC pool candle price at the second or minute, your rate, unit price | pool OHLCV request, candle timeframe and time |
| `implied_fill` | which token was priced first and how (its own tier, as a nested line), the exact swap ratio ("{rate} {other} per 1 {first}", from the receipt's `implied` field), unit price. Owner decision 2 on #24: only the derived side is `implied_fill`; the side priced first shows its own tier (`own_fill`, `candle`, `same_block` …) with `tier.<id>.explainPricedFirst` where one exists, plus "This side of your swap was priced first. Your exact swap ratio then priced the other side, {symbol}." Owner decision 1: a swap side the dead-token rule would value at $0 is derived this way from a priced other side instead | the first token's source record |
| `stable_reference` | "CoinGecko hourly price of {symbol}" and the hourly price time used (USDC/USDT: ADR 0014; SOL when no SOL/USDC pool candle covers the time, every SOL leg before May 2026: ADR 0015), unit price | coin `market_chart/range` request (coin id, `vs_currency=usd`, `interval=hourly`) |
| `same_block` | price from same-pool trades, number of trades used, block or ±1 min window | pool trades/range request |
| `candle` | pool candle price, timeframe (second, minute or day) and candle time | pool OHLCV request, pool status (including inactive or bonding curve) |
| `inactive_source` | "Last market price, {days} days before", last trade time | token request with the inactive-source flag, `last_trade_timestamp` |
| `needs_review` | no price; the reason chip and its explanation; "Nothing was guessed." | no receipt (by rule); what is known (amounts, time) still shown |

Notes that appear where they apply: Token-2022 transfer fee ("A transfer fee of {fee} tokens was
withheld; the price uses the amount you received."), scaled tokens ("Amounts are shown as stored on
chain; this token's issuer scales the displayed amount.").

## States

| State | What the user sees |
|---|---|
| loading | The sheet opens immediately with header (badge from the row) and section headings; values read "Loading…". |
| empty | `needs_review` leg: no price and no receipt by design. The sheet says "No price was set for this event, so there is no receipt." plus the reason and the known amounts. |
| error | Receipt fails to load: "Couldn't load this receipt." with Try again; the URL keeps `?receipt=` so a reload retries. Unknown receipt id in a shared link: "This receipt doesn't exist in this scan." with Close. |
| partial | A public link is unavailable (no CoinGecko coin page; explorer down): the row says "CoinGecko coin page: none in this scan's data" instead of a dead link (the scan does not look tokens up on CoinGecko's coin list, so it never claims a token is unlisted). A candle fell back from second to minute: the timeframe row says "minute (no trade in that second)". FX missing for that hour: value shown in USD with "No {fiat} rate for this hour." |
| success | All sections filled; "Copy link" confirms with "Link copied" for 3 s in a polite live region. |

## Interactions and keyboard path

- Opens from the row's Receipt button; focus goes to the drawer title (`tabindex="-1"`).
- Focus is trapped inside; Tab order: close → transaction ID copy → Solscan link → token address
  copy → request copy → pool link → links list → Copy link.
- Escape, the close button, a scrim click and browser Back all close it; focus returns to the row's
  button.
- Opening a shared URL with `?receipt=` opens the drawer over the list after the list loads.
- Motion: slide in by `--motion-drawer-shift` over `--motion-base`; with reduced motion it appears
  with no slide.

## Copy

| Key | English |
|---|---|
| `receipt.title` | Receipt |
| `receipt.close` | Close receipt |
| `receipt.section.yourTransaction.heading` | Your transaction |
| `receipt.headline.sell` | {amount} tokens for {received} {symbol} |
| `receipt.headline.buy` | {paid} {symbol} for {amount} tokens |
| `receipt.headline.receive` | Received {amount} tokens |
| `receipt.row.sold` | Sold |
| `receipt.row.received` | Received |
| `receipt.row.time` | Time |
| `receipt.row.txId` | Transaction ID |
| `receipt.row.tokenAddress` | Token address |
| `receipt.section.reference.heading` | Reference price at that second |
| `receipt.section.reference.headingMinute` | Reference price at that minute |
| `receipt.row.referencePrice` | {symbol} price |
| `receipt.row.rate` | Your rate |
| `receipt.row.rateValue` | {rate} {symbol} per {unit} (the leg's own token label, e.g. "SOL") |
| `receipt.row.unitPrice` | Unit price |
| `receipt.row.value` | Value |
| `receipt.row.usdValue` | {usd} in US dollars |
| `receipt.section.why.heading` | Why this evidence |
| `receipt.section.source.heading` | Matched CoinGecko trade |
| `receipt.section.source.headingCandle` | CoinGecko pool price |
| `receipt.row.request` | Request |
| `receipt.row.pool` | Pool |
| `receipt.row.block` | Block |
| `receipt.row.tradeTime` | Trade time |
| `receipt.row.candleTime` | Candle time |
| `receipt.row.timeframe` | Timeframe |
| `receipt.row.fetched` | Fetched |
| `receipt.row.hash` | Response hash |
| `receipt.link.geckoTerminal` | Pool on GeckoTerminal |
| `receipt.link.coinGecko` | Token on CoinGecko |
| `receipt.link.coinGeckoMissing` | CoinGecko coin page: none in this scan's data |
| `receipt.link.explorer` | Transaction on Solscan |
| `receipt.inactive.lastPrice` | Last market price, {days, plural, one {# day} other {# days}} before |
| `receipt.needsReview.noReceipt` | No price was set for this event, so there is no receipt. |
| `receipt.needsReview.nothingGuessed` | Nothing was guessed. |
| `receipt.note.transferFee` | A transfer fee of {fee} tokens was withheld; the price uses the amount you received. |
| `receipt.note.scaled` | Amounts are shown as stored on chain; this token's issuer scales the displayed amount. |
| `receipt.copyLink` | Copy link |
| `receipt.copied` | Link copied |
| `receipt.error.load` | Couldn't load this receipt. |
| `receipt.error.notFound` | This receipt doesn't exist in this scan. |
| `receipt.loading` | Loading… |
| `fx.label`, `attribution.text`, `tier.<id>.*`, `reviewReason.<id>.*` | shared (README) |

## Accessibility notes

- `role="dialog"`, `aria-modal="true"`, `aria-labelledby` the title. The page behind gets `inert`.
- Item rows are a `<dl>`; the total is a `<dl>` row too, with the double rule as a border (not an
  image).
- Monospace values have accessible names that say what they are ("Copy transaction ID").
- Exact amounts are never abbreviated in the drawer; the compact headline also has the exact amounts
  in the rows below it.
- External links state that they open a new tab; the icon is `aria-hidden`.
- At 375 every control is 44 px; the sticky footer leaves the focused element visible
  (`scroll-padding-bottom` equals the footer height).
- The request string is shown as text, selectable; it never contains a key (the API layer strips
  it; the UI shows what the API returns).
