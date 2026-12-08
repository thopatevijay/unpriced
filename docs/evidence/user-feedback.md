# Evidence: user feedback from real traders, and the Koinly import check (M5-01)

**Status: pending.** No tester has run a wallet yet and the Koinly import check has not been run.
This file holds the method only. Do not cite anything here (README, demo, submission) until the
sections below hold measured results.

## What is measured

- **Testers (3–5):** Solana traders who scan their **own** public wallet on the live app, try one
  export for their tax tool, and answer five questions:
  1. Did your tax tool show missing/$0 prices?
  2. How many of them did Unpriced price?
  3. Was any price wrong? (tx link)
  4. Could you follow the export steps without help?
  5. Would you use this at filing time?
- **Per tester:** country, tax tool, wallet size band (under 100 / 100–1,000 / over 1,000
  transactions), unpriced events **before** (the tax tool's count, as the tester reports it) and
  **after** (read from the tester's real scan in the app: "{priced} of {total} token movements have a
  price" and the "need review" count), quotes (only with consent), and problems found.
- **Koinly import check:** one Koinly Custom Prices file, made by Unpriced from a real scan of a public
  wallet, imported into the owner's Koinly account (Free plan, timezone UTC, base currency USD).
  Recorded: the error count, whether the extra `Source` column is accepted, the time per upload, the
  Missing prices count before and after the force-update, and what Koinly does with a transaction
  earlier than the file's first rate row.

## Privacy rules for this file

- No wallet address or handle unless the tester agreed; such a line ends with `(consent: yes)`.
- Scan ids are kept privately on issue #44, not here.
- Quotes are anonymous and used only with the tester's consent.
- Screenshots are cropped so no email, account name, wallet name or address is visible.
- Facts only: no tax advice and no claim about a tax outcome.

## Results per tester

Pending: no responses yet. Each tester gets one `## Tester <n>: <country>, <tax tool>, <size band>`
section here (the Validation Gate counts those headings, so none is written before real answers exist).

## Koinly import result

Pending: the owner has not run the Koinly import check yet. "Imports with 0 errors" may be claimed
only after this section records 0 errors from a real import.

## Problems found

Pending. Each problem a tester raises gets a BL-01 entry or a linked PR, listed here.
