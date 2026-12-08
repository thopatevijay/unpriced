# Screen: export

Routes `/scan/[id]/export` (chooser, M3-04) and `/scan/[id]/export/koinly` (guided Custom Prices
flow, M3-03). Formats per ADR 0007. Koinly behaviour is from `docs/evidence/koinly-custom-prices.md`.

## Purpose and five-second message

**Pick your tax tool; get exactly the file or steps it accepts, with no duplicates.** For Koinly:
**{n} tokens to upload, one file each, in this order.**

## Layout

**375 (base)**
```
H1 "Export for your tax tool" (serif 2xl)
CoverageBanner (incomplete history), if not complete
PricingCoverageSummary (one line: "{n} events need review: they are in these files without a price")
Which tool do you use?  (radio cards, one per row)
 ( ) Koinly          Custom Prices, guided per token
 ( ) Awaken          Full-wallet CSV
 ( ) KoinX           Full-wallet CSV
 ( ) CoinTracker     Checklist of edits
 ( ) Other           Generic CSV or JSON
[Continue]
Attribution
```
**768 (`md:`)**: radio cards in a two-column grid; the selected tool's panel opens below the grid
(not a new page, except Koinly).
**1440 (`lg:` from 1024)**: chooser on the left (5/12), the selected tool's panel on the right
(7/12), sticky while scrolling.

Koinly guided flow at **375**: the upload count first, then an ordered list of step cards (a real
sequence, so numbered). At **768** the same, max width 52 rem. At **1440** a two-column page: steps
(8/12) and a sticky "How Koinly uses these files" note (4/12).

## Components

- `ToolChooser`: `<fieldset>` of radio cards (label + one-line description). Koinly first.
- `IncompleteHistoryBanner`: the `CoverageBanner` whenever `history_coverage` is not `complete`, with
  the line "Files from this scan don't include the missing history."
- **Koinly panel** (`/export/koinly`):
  - `UploadCount` up front: "{tokens} tokens to upload, one file each." Tokens ordered by value at
    stake. "About {minutes} minutes" is added only once M5-01 has measured the time per upload (open
    question below).
  - `TokenStepCard` per token: number, symbol and token address (copy button), rows in the file,
    value at stake; "Download CSV" button; the exact Koinly path: Settings → Custom prices → Import;
    choose the token by **searching its symbol or name** in the Currency box, then **picking the
    result whose address starts and ends like this one**; price currency USD, dates are UTC; a "Done"
    checkbox kept in local storage only. Koinly's search does not match a contract address (mixed or
    lower case: "No options"); it lists each result as `<SYMBOL>` over `<Name> - <first 6>…<last 6>`,
    in lower case (measured 2026-12-08, BL-01 7517498793: `BQPCOIN` / `BQPCoin - j32a3d…2jpump`). The
    Koinly instructions are a numbered sub-list in the order the user acts (import path, search, pick
    the result, currency). Each card shows:
    - the search term in bold monospace: the scan's **sanitised** symbol for the mint (never raw
      metadata). With no symbol, the line says to search the symbol or name the user's Koinly
      transactions show for the token, and no term is shown.
    - the address to match, in bold monospace, the way Koinly shows it: first 6 + "…" + last 6, lower
      case (`j32a3d…2jpump`), with the hint that Koinly shows it this way and that searching the full
      address finds nothing. The full address with its Copy button stays at the top of the card; the
      token is still identified by mint.
  - `FinalStep` after the last token: in Koinly, Settings → Custom prices → "To force-update all
    existing transactions, click here" → Confirm. Koinly applies custom prices to existing rows only
    after this step (evidence §5). The dialog text Koinly shows is quoted so the user recognises it.
  - `HowKoinlyUsesThese`: Koinly uses the most recent custom price at or before each transaction
    (evidence §1); a file with two rows at the same second is rejected whole (evidence §4), so each
    file has one rate per second.
- **Awaken / KoinX panel**: warning banner "This file replaces your synced wallet. Don't upload it
  alongside the synced wallet, or transactions may be counted twice." + "Download CSV". KoinX values
  are in the chosen fiat when KoinX supports it (USD, EUR, INR), otherwise USD, stated next to the
  button.
- **CoinTracker panel**: `ChecklistTable` (tx ID, UTC time, token address, symbol, quantity, unit
  price, total, action "Edit cost basis" or "Edit proceeds"), "Download checklist CSV", and the line
  "CoinTracker has no import column for values, so these are edits you make by hand." Rows have a
  "Done" checkbox kept in local storage.
- **Other panel**: "Download CSV" (one row per token movement) and "Download JSON" (the whole scan,
  including coverage and records).
- `Attribution` next to every download, and inside each file (README §9).

## States

| State | What the user sees |
|---|---|
| loading | Chooser renders at once; the selected panel shows its headings with "Preparing your file…" on the download button (`aria-busy`). Koinly index: "Counting tokens to upload…". |
| empty | No priced events to export: "There is nothing to export yet: no event in this scan has a price." with a link to the fix list. Koinly with zero tokens: "No Custom Prices needed. Koinly already has prices for every event here." |
| error | Generation failed: inline error under the button, "Couldn't create the file. Try again." Download blocked by the browser: "Your browser blocked the download. Allow downloads for this site and try again." |
| partial | `needs_review` events are counted. What each file does with them differs, and the line says which: Awaken, KoinX, generic CSV/JSON and the CoinTracker checklist keep them **without a price** (empty value, 0 in KoinX, with the reason): "{n} events need review: they are in these files without a price." Koinly Custom Prices **leaves them out**: "{n} events need review and are not in these files." (`export.koinly.excluded`, M3-03). Decided in M3-04 (BL-01 7477074079); history incomplete (banner); some Koinly steps done and others not ("{done} of {tokens} uploaded", from local storage). |
| success | File downloaded: the button reads "Downloaded" with a check for 3 s and the step card shows "Now import it in Koinly". All Koinly steps ticked: "All {tokens} files uploaded. Last step: force-update in Koinly." |

## Interactions and keyboard path

- Chooser: arrow keys move between radios (native `<fieldset>` behaviour); Tab → Continue (375) or
  into the panel (768+).
- Koinly flow: Tab → upload count (text) → step 1: copy address → Download CSV → Done checkbox →
  step 2 … → final step link text → attribution.
- Ticking "Done" collapses the card to one line and moves focus to the next step's Download button.
- Download buttons are `<a download>` to the API route so they work without JavaScript.

## Copy

| Key | English |
|---|---|
| `export.title` | Export for your tax tool |
| `export.chooser.legend` | Which tool do you use? |
| `export.tool.koinly` | Koinly |
| `export.tool.koinly.desc` | Custom Prices, guided per token |
| `export.tool.awaken` | Awaken |
| `export.tool.awaken.desc` | Full-wallet CSV |
| `export.tool.koinx` | KoinX |
| `export.tool.koinx.desc` | Full-wallet CSV |
| `export.tool.cointracker` | CoinTracker |
| `export.tool.cointracker.desc` | Checklist of edits |
| `export.tool.other` | Other |
| `export.tool.other.desc` | Generic CSV or JSON |
| `export.continue` | Continue |
| `export.banner.incomplete` | Files from this scan don't include the missing history. |
| `export.excluded` | {count, plural, one {# event needs review: it is in these files without a price.} other {# events need review: they are in these files without a price.}} |
| `export.koinly.excluded` | {count, plural, one {# event needs review and is not in these files.} other {# events need review and are not in these files.}} |
| `export.koinly.count` | {tokens, plural, one {# token to upload} other {# tokens to upload}}, one file each. |
| `export.koinly.minutes` | About {minutes} minutes. |
| `export.koinly.step.title` | {symbol} |
| `export.koinly.step.rows` | {rows, plural, one {# price} other {# prices}} |
| `export.koinly.step.download` | Download CSV |
| `export.koinly.step.path` | In Koinly: Settings → Custom prices → Import. |
| `export.koinly.step.search` | In the Currency box, search for the token's symbol or name: **{symbol}** |
| `export.koinly.step.searchUnknown` | In the Currency box, search for the token's symbol or name, as your Koinly transactions show it. |
| `export.koinly.step.match` | Pick the result whose address starts and ends like this: **{first 6 … last 6, lower case}** |
| `export.koinly.step.matchHint` | Koinly shows the first 6 and last 6 characters of the address, in lower case. Searching the full address finds nothing. |
| `export.koinly.step.currency` | Set the price currency to USD. Dates in the file are UTC. |
| `export.koinly.step.done` | Done |
| `export.koinly.final.title` | Last step: apply the prices |
| `export.koinly.final.body` | In Koinly, open Settings → Custom prices and choose "To force-update all existing transactions, click here", then Confirm. Koinly applies custom prices to existing transactions only after this. |
| `export.koinly.how.title` | How Koinly uses these files |
| `export.koinly.how.body` | Koinly uses the latest custom price at or before each transaction. Each file has at most one price per second, because Koinly rejects a file with two prices at the same time. |
| `export.koinly.progress` | {done} of {tokens} uploaded |
| `export.koinly.allDone` | All {tokens} files uploaded. Last step: force-update in Koinly. |
| `export.koinly.empty` | No Custom Prices needed. Koinly already has prices for every event here. |
| `export.replace.warning` | This file replaces your synced wallet. Don't upload it alongside the synced wallet, or transactions may be counted twice. |
| `export.koinx.fiat` | Values in {fiat}. |
| `export.cointracker.note` | CoinTracker has no import column for values, so these are edits you make by hand. |
| `export.cointracker.action.costBasis` | Edit cost basis |
| `export.cointracker.action.proceeds` | Edit proceeds |
| `export.cointracker.download` | Download checklist CSV |
| `export.other.csv` | Download CSV |
| `export.other.json` | Download JSON |
| `export.preparing` | Preparing your file… |
| `export.downloaded` | Downloaded |
| `export.empty` | There is nothing to export yet: no event in this scan has a price. |
| `export.error.generate` | Couldn't create the file. Try again. |
| `export.error.blocked` | Your browser blocked the download. Allow downloads for this site and try again. |

"Cost basis" and "proceeds" appear only in the CoinTracker checklist because CoinTracker's own
screens use those words (README §4).

## Accessibility notes

- The chooser is a real `<fieldset>`/`<legend>` with radios; cards are the radio labels (whole card
  clickable, 44 px minimum).
- Step cards are an `<ol>`; each card's heading includes the step number and symbol.
- The replace warning is a `warning` banner with icon and title, placed before the download button
  so it is read first.
- "Done" checkboxes have names that include the token ("Done: {symbol} uploaded").
- Copy buttons announce "Address copied" politely.

## Open question

"About {minutes} minutes" needs a measured time per upload. Until M5-01 times a real import, the
screen shows the token count only, so no unmeasured estimate is printed.
