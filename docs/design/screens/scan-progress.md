# Screen: scan progress

Route `/scan/[id]` while the scan is not terminal (`src/app/scan/[id]/page.tsx`). Built in M1-05,
which also shows the raw event list on this page until M2-07 replaces it with the fix list.
Polling per ADR 0010. Shared state words: [`../README.md`](../README.md) §10.

## Purpose and five-second message

**Your wallet is being read and priced, here is exactly how far it has got.** No spinner without
a sentence: every moment shows the state in plain words and real counters.

## Layout

**375 (base)**
```
┌ header: wordmark · wallet (middle-truncated) ┐
│ H1 "Scanning your wallet" (serif 2xl)        │
│ ScanStateLine: icon + label + sentence       │
│ Transactions read      4,000 of 8,622        │
│ [██████████░░░░░░░░░░]                       │
│ Token movements priced  starts after reading │
│ Updated 2 s ago                              │
│ Steps (ordered list, vertical)               │
│  1 Reading transactions   ✓ / current / next │
│  2 Finding prices                            │
│  3 Writing records                           │
│ CoverageBanner (once known)                  │
│ Events read so far (cards)                   │
├ footer: Data by CoinGecko API ───────────────┤
```
Counter rows put the label left and the value right on one line; they wrap to two lines if the
translation is long.

**768 (`md:`)**: progress panel full width at the top (max 52 rem), steps shown as a horizontal
ordered list under the bar; event list as a table below.

**1440 (`lg:` from 1024)**: two columns. Left (4/12): the progress panel, `position: sticky` under
the header, holding state line, counters, bar, steps, banner. Right (8/12): the event list table.

The step list is numbered because it is a real sequence (`queued → reading → pricing → recording →
complete`, docs/architecture.md §2).

## Components

- `ScanStateLine`: state icon + label + sentence from `scanState.<state>`.
- `ProgressCounter` × 3: transactions read / total (total from the pre-flight count); token
  movements priced / total; records written (shown only in `recording`). A bar is shown only when the
  total is known; before the pre-flight count returns, the line reads "Counting transactions…".
- Token movements priced: `{priced}` is `counters.legsPriced` (movements given a price; those left for
  review are not counted) and `{total}` is `legsTotal` from `GET /api/scans/:id`, the movements the read
  stored (null until the read has finished). Both are real counts; nothing is estimated, so the value
  can end below the total. "{priced} of {total}" and its bar appear only when `legsTotal` is known and
  above 0; the bar shows only while pricing runs (`pricing`, or `waiting_for_data` after the read). In
  `recording` and after, the row keeps "{priced} of {total}" without a bar.
- `StepList`: ordered list; each step has an icon for done (`status-success`), current (state icon)
  and not started (empty circle) plus its label, so status is not colour alone.
- `CoverageBanner` (README §7) as soon as `history_coverage` is known.
- `UpdatedAgo`: "Updated {seconds} s ago"; turns into "Paused while this tab is hidden" when hidden.
- `RawEventList` (M1-05): columns time (local + UTC), kind, legs (shortened token address + amount
  formatted from raw + decimals), transaction ID linked to an explorer. Paginated by cursor with a
  "Show more" button, never infinite scroll.

## States

| State | What the user sees |
|---|---|
| loading | First fetch of `GET /api/scans/:id`: the panel layout with labels present and values replaced by "Loading…" text (no grey skeleton bars without words). |
| `queued` | State line "Waiting to start". Counters hidden; the steps list shows step 1 as next. |
| `reading` | Transactions read {read} of {total}, bar filling. Event list fills page by page. |
| `pricing` | Transactions read shows the final count with a check; Token movements priced {priced} of {total} with its bar. |
| `pricing`, total unknown | `legsTotal` is null or 0: the "{priced} of {total}" value and its bar are hidden; the row reads "{priced} so far" (`scanProgress.counter.pricedSoFar`), never an estimated total. Before the read finishes it reads "Starts after reading". |
| `recording` | Records written {written} of {dead}. |
| `waiting_for_data` | Icon `state-paused`, label "Paused, will continue", sentence "A data source is busy. The scan will continue from where it stopped; nothing is lost." Counters stay at their last values, the bar keeps its fill (no animation), and a line shows "Checking again in {seconds} s". Not an error colour: uses `--warning-*` with the paused icon. |
| empty | The wallet has no transactions: the scan completes at once and the page shows "This wallet has no transactions on Solana mainnet." with a link back to start. The event list's own empty state: "No events read yet." while reading. |
| error | Scan `failed`: an `error` banner, "The scan stopped after several tries. What was read is kept, and the gaps are marked." with the affected ranges listed and a "Scan again" button. Network errors while polling: a quiet inline line "Can't reach Unpriced. Retrying in {seconds} s." (the scan itself keeps running server-side). Unknown scan id: "This scan doesn't exist or has expired. Scans are kept for 30 days." |
| partial | Terminal with gaps: `truncated` or `pre_2022_gap` coverage banner, or `failed` after some steps. What was read is listed; the banner states the size of the gap. |
| success | `complete`: state line "Done", then the page becomes the fix list (M2-07). In M1-05 the raw event list stays with "{count} events read." |
| offline | Polling stops; "You're offline. Progress will update when you reconnect." The last known counters stay visible. |

## Interactions and keyboard path

- Polling every 2 s; after 2 minutes every 5 to 10 s; stops when terminal or when the tab is hidden
  (ADR 0010). Nothing on the page moves focus when values update.
- Tab order: header wallet copy button → "Scan again" (when shown) → coverage banner link → event
  list (each transaction ID link, then "Show more") → footer.
- "Show more" appends rows and moves focus to the first new row.
- Reduced motion: the bar width changes without transition.

## Copy

| Key | English |
|---|---|
| `scanProgress.title` | Scanning your wallet |
| `scanProgress.counter.transactions` | Transactions read |
| `scanProgress.counter.transactionsValue` | {read} of {total} |
| `scanProgress.counter.counting` | Counting transactions… |
| `scanProgress.counter.priced` | Token movements priced |
| `scanProgress.counter.pricedPending` | Starts after reading |
| `scanProgress.counter.pricedValue` | {priced} of {total} |
| `scanProgress.counter.pricedPercent` | Token movements priced: {percent}% |
| `scanProgress.counter.pricedSoFar` | {priced} so far |
| `scanProgress.counter.pricedNone` | Nothing priced |
| `scanProgress.counter.pricedNotStarted` | Not started |
| `scanProgress.counter.records` | Records written |
| `scanProgress.updated` | Updated {seconds} s ago |
| `scanProgress.hidden` | Paused while this tab is hidden |
| `scanProgress.waiting.retry` | Checking again in {seconds} s |
| `scanProgress.steps.label` | Scan steps |
| `scanProgress.empty.noTransactions` | This wallet has no transactions on Solana mainnet. |
| `scanProgress.empty.noEventsYet` | No events read yet. |
| `scanProgress.error.failed.action` | Scan again |
| `scanProgress.error.unreachable` | Can't reach Unpriced. Retrying in {seconds} s. |
| `scanProgress.error.notFound` | This scan doesn't exist or has expired. Scans are kept for 30 days. |
| `scanProgress.offline` | You're offline. Progress will update when you reconnect. |
| `scanProgress.events.title` | Events read so far |
| `scanProgress.events.count` | {count, plural, one {# event read} other {# events read}} |
| `scanProgress.events.more` | Show more |
| `scanProgress.events.col.time` | Time |
| `scanProgress.events.col.kind` | What happened |
| `scanProgress.events.col.tokens` | Tokens |
| `scanProgress.events.col.tx` | Transaction |
| `scanState.queued.label` … `scanState.failed.sentence` | README §10 table |
| `coverage.history.*` | README §7 |

Sample in the layout sketch: 8,622 is the large wallet's real count (`docs/evidence/helius-gtfa.md`
§3); 4,000 is a layout placeholder.

## Accessibility notes

- The state line is in an `aria-live="polite"` region. Counters are not live; instead the region
  announces state changes and each 25% step of the current counter ("Transactions read: 50%").
- The bar is `role="progressbar"` with `aria-valuenow`, `aria-valuemax` and `aria-valuetext`
  ("4,000 of 8,622"). The token-movements bar has its own label ("Token movements priced") and
  value text ("120 of 300"); while it shows, the live region announces its quarters
  ("Token movements priced: 50%").
- `failed` and unknown-scan errors use `role="alert"` once.
- Event times use `<time datetime>`; the explorer links say "View transaction {shortId} on Solscan"
  in their accessible name.
- At 375, counters and step labels never truncate; they wrap.
