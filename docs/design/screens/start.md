# Screen: start

Route `/` (`src/app/page.tsx`). Built in M1-05 (paste), M3-05 (Koinly file), M4-03 (connect).
Shared vocabulary, tokens and components: [`../README.md`](../README.md).

## Purpose and five-second message

The judge and every new user land here. In five seconds they must know: **paste a Solana wallet,
and every trade a tax tool can't price gets an exact price with its source.** They must also see
what the scan reads and that it never asks for a key or a signature.

## Layout

**375 (base)**
```
┌ header: wordmark ─────────────────┐
│ H1 (serif 2xl, 3 lines max)       │
│ one-sentence subline              │
│ [Wallet address            ]      │
│ help text                         │
│ [ Scan wallet (full width)   ]    │
│ [ Connect wallet (secondary) ]    │
│ Try a public wallet (link)        │
│ ── What the scan reads ──         │
│ 3 short lines with icons          │
│ ▸ Optional: add Koinly's export   │  (disclosure, closed)
├ footer: Data by CoinGecko API ────┤
```
All controls full width, 44 px tall. The form is above the fold on a 375 × 667 screen.

**768 (`md:`)**: one column, max width 36 rem, left-aligned with the header; buttons sit side by side
(Scan wallet, Connect wallet).

**1440 (`lg:` from 1024)**: two columns in the 72 rem container. Left (7/12): H1 (serif 3xl),
subline, form, "What the scan reads". Right (5/12): **Example receipt**, a static, non-interactive
`ReceiptDrawer` body showing one recorded public trade (the sample in
[`receipt-drawer.md`](receipt-drawer.md)), captioned "Example receipt from a recorded public trade,
5 Dec 2026". This is the judge's proof of what the product does before they scan.

## Components

- `WalletAddressField`: label, help, inline error; monospace input; `autocomplete="off"`,
  `spellcheck="false"`, `inputmode="text"`. Client check: base58 alphabet, 32 to 44 characters; the
  server stays authoritative.
- Primary button "Scan wallet"; secondary "Connect wallet" (Wallet Standard; reads the public
  address only and fills the field; never requests a signature here).
- "Try a public wallet" link: fills the field with a real public wallet from the ground-truth set
  (M2-08 chooses it). It is a real scan through the normal path, not a demo mode.
- `ScanReadsList`: three lines, each with an icon (`state-reading`, `tier-candle`, `device`).
- `KoinlyDropZone` (M3-05) inside a `<details>` disclosure.
- `Attribution` in the global footer.

## States

| State | What the user sees |
|---|---|
| empty | The default: empty field, help text visible, Scan wallet enabled (validation runs on submit and on blur, not on every key). |
| loading | After submit: the Scan wallet button shows "Starting scan…" with a small inline progress icon and `aria-busy="true"`; the field is read-only. If the server finds a scan of this wallet from the last 24 hours, the line changes to "This wallet was scanned {ago}. Opening those results." |
| error | Inline under the field for a bad address. For API errors, an `error` banner above the form with `role="alert"`: 429 shows the retry time; 503 daily cap; 403 bot check; network offline. Each has a next step (see Copy). The field keeps its value. |
| partial | Koinly file read with some rows skipped: "Read {rows} rows. {skipped} rows were skipped: {reason}." The scan can still start. A connected wallet on a non-mainnet cluster: "This wallet is connected to {cluster}. Scans read Solana mainnet." with the address still filled. |
| success | Scan created: navigate to `/scan/{id}` (progress). Koinly file accepted: "{rows} rows read. The file stays on your device." with a check icon. |
| offline | Field usable; Scan wallet disabled with the reason beside it: "You're offline. Connect to scan." |

## Interactions and keyboard path

Tab order: skip link → wordmark → wallet field → Scan wallet → Connect wallet → Try a public wallet →
Koinly disclosure (Enter or Space opens) → file input → footer link.
- Enter in the field submits. Escape in the field does nothing (no hidden clearing).
- On a validation error, focus moves to the field and the error is linked by `aria-describedby`.
- On an API error, focus moves to the banner heading.
- Drag and drop onto the Koinly zone works, and the file input is the keyboard path.
- Pasting an address with spaces or a `solana:` prefix is trimmed before validation; the trimmed
  value is shown.

## Copy

| Key | English |
|---|---|
| `start.hero.title` | Prices for the Solana trades your tax tool can't price |
| `start.hero.subline` | Paste a wallet. Every trade without a reliable price gets a price with its source, in your currency, or a plain reason why it doesn't. |
| `start.form.wallet.label` | Wallet address |
| `start.form.wallet.help` | A Solana address. Unpriced reads public transactions only and never asks for a private key or recovery phrase. |
| `start.form.submit` | Scan wallet |
| `start.form.submitting` | Starting scan… |
| `start.form.connect` | Connect wallet |
| `start.form.connect.help` | Connecting only reads your address. Nothing is signed. |
| `start.form.tryPublic` | Try a public wallet |
| `start.form.cached` | This wallet was scanned {ago}. Opening those results. |
| `start.reads.title` | What the scan reads |
| `start.reads.history` | This wallet's public transactions on Solana. |
| `start.reads.market` | CoinGecko market data for the tokens those transactions touched. |
| `start.reads.nothingElse` | Nothing else: no sign-in, no private key, no personal data. Scans are deleted after 30 days. |
| `start.koinly.toggle` | Optional: add Koinly's Missing rates export |
| `start.koinly.help` | The file stays on your device. It is read in this browser and never uploaded. Koinly offers this export on paid plans. |
| `start.koinly.accepted` | {rows, plural, one {# row read} other {# rows read}}. The file stays on your device. |
| `start.koinly.partial` | Read {rows} rows. {skipped} rows were skipped: {reason}. |
| `start.koinly.error.notKoinly` | This isn't a Koinly bulk-edit export. Export it from Koinly's Missing prices list with "Bulk edit in Excel". |
| `start.koinly.error.tooLarge` | This file is larger than 30 MB or 100,000 rows. Export one tax year at a time. |
| `start.error.invalidAddress` | This isn't a Solana address. Check for a missing or extra character. |
| `start.error.invalidCharacter` | This isn't a Solana address. It contains "{char}", which Solana addresses never use. |
| `start.error.cluster` | This wallet is connected to {cluster}. Scans read Solana mainnet. |
| `start.example.caption` | Example receipt from a recorded public trade, 5 Dec 2026 |
| `error.rate_limited.title` | Too many scans from this network |
| `error.rate_limited.body` | Try again at {time} ({minutes} min). |
| `error.daily_cap.title` | Today's scans are used up |
| `error.daily_cap.body` | Unpriced runs a fixed number of scans a day to stay within its data budget. Try again after {time} UTC. |
| `error.bot_check.title` | The bot check didn't pass |
| `error.bot_check.body` | Reload the page and try again. If it keeps happening, try another browser. |
| `error.offline.title` | You're offline |
| `error.offline.body` | Connect to the internet to scan. Your address stays in the field. |

The 100,000-row limit is Koinly's own export limit and is the binding one; the 30 MB (30 MiB) byte limit sits above a 100,000-row file of real-length rows (~25 MB; owner decision 2026-12-07, M3-08). The 30-day deletion comes from
`docs/architecture.md` §1 (Data).

## Accessibility notes

- One `<h1>`; the form is a `<form>` with a visible label; the error is `aria-invalid` plus
  `aria-describedby` on both help and error.
- Buttons are 44 px tall at every width on this screen (it is the most-used touch surface).
- The example receipt at 1440 is readable by assistive technology but contains no focusable elements; its
  caption is its accessible name (`<figure>` + `<figcaption>`).
- No autoplaying motion. "Starting scan…" is announced through `aria-live="polite"` on the button's
  status text.
- Devanagari and diacritics: the H1 has room for two extra lines at 375 when translated; do not fix
  its height.
