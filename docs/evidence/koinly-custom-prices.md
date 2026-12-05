# Evidence: Koinly Custom Prices matching rule, plan gate, picker, collisions; "Missing prices" row kinds

Observed by the owner on 2026-12-05. The manager session ran the steps in the owner's Chrome, on the
owner's own Koinly account, and the owner approved each irreversible step. The steps are in the M0-06
runbook (gitignored); the raw notes are in `docs/recon/koinly.md` (gitignored). This file holds
counts and Koinly behaviour only: no wallet address, transaction hash, token name or description.

Setup: Koinly **Free** plan, base currency USD, timezone UTC. The wallet was the public M0-03 fixture
wallet `pumpfun-trader` (208 on-chain transactions per M0-03), added as a separate auto-synced
Solana wallet.

## 1. Matching rule: **previous** (step function)

Koinly applies **the most recent custom price at or before the transaction time**. It does not use
the nearest rate and does not interpolate. *Observed by owner on 2026-12-05.*

The test transaction was a Send: the token side of a token → USDC swap. `T` is its UTC time.

| Test | Custom price rows (`Date,Rate`) | Import | Rate Koinly applied | Reading |
|---|---|---|---|---|
| 1 | T-1h 1.00 · T 2.00 · T+1h 7.00 | 0 errors | 2.00 at T; also 2.00 on rows 1-2 min after T | an exact row is used; later rows keep it until the next row |
| 2 | T-1h 1.00 · T+30m 4.00 | 0 errors | 1.00 at T and on rows 1-2 min after T | **previous**: not the nearest rate (4.00), not interpolated (3.00), not the average (2.50) |
| 3 | T-30m 5.00 · T+1h 9.00 | not run | — | not needed: test 2 already rules out nearest and interpolated |

Not tested: a transaction **earlier than the first** custom price row, where no "previous" rate
exists.

## 2. Plan availability

*Observed by owner on 2026-12-05.*

- **Custom Prices import works on the Free plan.** There was no upgrade prompt. The menu path is
  Settings → Custom prices → Import. The dialog has Currency, Price currency, and a CSV with
  `Date, Rate`, and says "Dates must be in UTC".
- **"Bulk edit in Excel" (the Missing prices export) is paid-only.** Modal text: "You need a paid
  plan for the relevant tax year to export/import data."

## 3. Picker by mint

*Observed by owner on 2026-12-05.*

- Searching the Currency picker by **contract address (mint)** finds **exactly 1** match. Koinly
  displays the mint **lowercased**, but Solana mints are case-sensitive base58.
- Searching by **symbol** returns **5 or more** matches: different tokens, on several chains.
- So the exporter must tell the user to search by mint, and shouldn't expect the shown address to
  match the mint's case.

## 4. Timestamp collision behaviour

*Observed by owner on 2026-12-05.*

Test 4 imported a file with two rows at the same time (`T,2.00` and `T,8.00`). **The whole file is
rejected** and nothing is imported (0 rates listed afterwards). The error was "File contains a
duplicate date on row <T>,8.00". A file must never contain two rows with the same timestamp.

## 5. Custom prices do not re-price existing rows until a force-update

*Observed by owner on 2026-12-05.*

The page says custom prices "apply only to transactions missing prices or to new transactions".
Even so, importing them **did not** re-price the existing missing-price rows: after about 5
minutes there were still 14 missing.

They applied only after Settings → Custom prices → "To force-update all existing transactions, click
here" → Confirm. The confirm dialog says: "This will force all existing transactions to use custom
prices. If a custom price is not found, it will use the market price. This can impact your past
reports. This action cannot be reversed."

After the force-update, missing prices went from 14 to 9: all 5 rows of the tested token were priced.
Exchange rows kept their SOL-side value.

## 6. "Missing prices" row kinds (counts only)

*Observed by owner on 2026-12-05,* by reading Koinly's filtered transaction list.

- The filter is labelled **Warnings → "Missing prices"**; the URL parameter is
  `missing_rates=true`. The note on each row reads "No market price found for <token> on this date."
- Koinly shows **370 rows** for the wallet's 208 on-chain transactions, because it splits some
  transactions into several rows.
- **14 rows** are missing prices, which is **3.8 %** of all rows.

| Kind (Missing prices filter + type filter) | Count | Share of the 14 |
|---|---|---|
| SOL/USDC ↔ token swap (Exchange) | 0 | 0 % |
| token ↔ token swap (Exchange) | 0 | 0 % |
| airdrop / receive (Deposit) | 5 | 36 % |
| send (Withdrawal/Send) | 9 | 64 % |
| other | 0 | 0 % |

What the rows turned out to be:

- Koinly prices plain SOL ↔ token Exchanges on its own, from the SOL side, so none of them is missing a price.
- Every missing-price row is a **Send or a Deposit**.
- Several come in Send/Deposit pairs with the same counterparty and amount. Koinly labels them with
  bonding-curve, PumpSwap or Jupiter-order tags.
- At least one "Send" is really a **token → USDC swap** that Koinly split into transfers. The same
  transaction, checked on public RPC, also credited the wallet 2.59573 USDC. Its price is therefore
  fixed by the transaction's own fill (Unpriced's `own_fill`), even though Koinly lists it as a
  priceless Send.

This disproves the plan's guess that missing-rate rows would be "mostly SOL↔token swaps" in the shape
Koinly shows them. At least one of these rows is still priceable by its own fill, once the transfers
are matched back to their transaction.

## 7. Count script: not validated on real data

`scripts/spikes/count-koinly-missing.ts` **was not run on a real export**, because the export is
paid-only on Free (§2). The counts in §6 come from Koinly's filters. The script is tested only on
synthetic rows (`scripts/spikes/koinly-missing.test.ts`), so its header handling for the bulk-edit
layout still rests on the documented header (research note §1b), not on a file anyone has
downloaded. **No Koinly export header was observed.**

## 8. Consequences for later tickets

- **M3-03** (Custom Prices exporter):
  - Write one `Date,Rate` row per priced event, in UTC `YYYY-MM-DD HH:mm:ss`.
  - Never write two rows with the same timestamp: one duplicate rejects the whole file. If the
    plan's "+1 s" shift is kept, it must never land on another row's timestamp. The safer rule is
    to dedupe to one rate per second.
  - Because the rule is "previous", a rate holds until the next row. Events of the same token close
    together need their own rows.
  - Tell the user to search the picker by mint, and to run the irreversible force-update after
    importing, quoting Koinly's warning.
  - Rows before the first rate are untested.
- **M3-05** (Missing prices parser): the export needs a paid Koinly plan. Free users have no file to
  give Unpriced. Missing-price rows show up as Send/Deposit, not Exchange, so matching back to
  transactions by hash is needed.
- **M5-02 / M5-03:** "a Custom Prices file imports with 0 errors" is observed (tests 1 and 2) for a
  file with no duplicate timestamps. Pricing the existing rows also needs the force-update.
