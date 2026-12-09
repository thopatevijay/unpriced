# Evidence: user feedback and the Koinly import check (M5-01)

**Status: final (2026-12-09).** This file records one measured result, the Koinly import check. It
contains **no external tester results**: no trader outside the project ran their wallet and answered
the questions in time, so no tester numbers, quotes or counts appear here, and none are estimated.

## External tester results: none

- **What was planned:** 3–5 Solana traders scan their own public wallet on the live app, try one
  export for their tax tool and answer five questions (missing prices in their tax tool, how many
  Unpriced priced, any wrong price, could they follow the export steps without help, would they use
  it at filing time).
- **What happened:** the invitation was posted as a call in the CoinGecko Builders Hub Telegram
  group on 2026-12-08 at 13:13 UTC. It got no usable replies in time. Posting to an X Community was
  skipped.
- **Decision:** on 2026-12-09 the owner closed tester recruitment with no replies used and waived the
  ticket's "≥ 3 tester sections" criterion
  ([#44 comment](https://github.com/thopatevijay/unpriced/issues/44#issuecomment-7543323816)).
- **Consequence for claims:** nothing in the README, demo or submission may say that users or traders
  tested Unpriced, or quote a tester. The usefulness evidence is the ground-truth eval
  (`docs/evidence/accuracy.md`) and the Koinly import result below.

## Koinly import result

A Koinly Custom Prices file made by Unpriced from a real production scan of a public wallet (the
M0-06 test wallet, a public pump.fun trader) was imported into the owner's Koinly account. The check
was run on 2026-12-08, about 12:15–12:40 UTC, by the project's agent in the owner's browser with the
owner's authorisation. Account timezone: UTC for the check. The scan id and wallet address are kept
privately on issue #44, not here.

| What | Measured |
|---|---|
| Export page for the scan | 43 tokens to upload, 4 events need review |
| Token tested | `BQPCOIN`, one of the tokens Koinly itself listed as missing a price |
| File | header `Date,Rate,Source`, 2 data rows, 2026-12-05 12:19:05 and 12:20:13 UTC |
| **Import errors** | **0.** Koinly added 2 custom price rows (Dec 5 2026 12:19 and 12:20) and showed no error |
| Extra `Source` column | Accepted: the 3-column file imported as is |
| Koinly "Missing prices" before the import | 14 |
| Koinly "Missing prices" after the force-update | 12 (both `BQPCOIN` transactions priced) |
| A transaction earlier than the file's first rate row | Stays missing. With the 12:19 rate deleted and a force-update, the 12:19 transaction went back to "No market price found" (count 13). Koinly does not back-fill an earlier transaction from a later custom price |
| Time per upload | Not measured: the check was agent-driven, not a person's timing. The dialog (pick the token, choose the file, Import) took seconds |

Scope of the claim: **one token, one file of 2 rows, 0 errors**, and Koinly's missing-price count fell
from 14 to 12 for that token's 2 transactions. Other tokens of the same scan were not imported.

Screenshot (Koinly → Settings → Custom prices after the import; cropped, no account details):

![Koinly Custom prices list showing the two imported BQPCoin rows](m5-01/koinly-import.png)

The list's Price column displays `$0.00` for both rows. That is Koinly's list display; the rate values
in the file are not recorded in this check, so this file does not state them. Koinly treated both
transactions as priced (missing count 14 → 12).

**Cleanup after the check:** all custom prices deleted, the account timezone set back to the owner's
own (saved and still shown after a reload), and the test wallet deleted from the Koinly account. No
exported CSV left in the downloads folder.

**Not checked:** a real Awaken or KoinX import (BL-01 7477073380, still waiting on the owner).

## Problems found

| Problem | Where it is tracked |
|---|---|
| Our Koinly steps said to search the token by contract address; Koinly's import search returns "No options" for an address and matches symbol or name only | BL-01 [7517498793](https://github.com/thopatevijay/unpriced/issues/1#issuecomment-7517498793), fixed in [#140](https://github.com/thopatevijay/unpriced/pull/140) (steps now say search by symbol, then match the address) |
| A transaction earlier than a token's first rate row stays missing in Koinly | BL-01 [7441501015](https://github.com/thopatevijay/unpriced/issues/1#issuecomment-7441501015) (updated with this result). The export writes a rate row at each event's own time, so every exported event has a rate at or before it |

## Privacy rules for this file

- No wallet address, token mint or personal handle appears here. Scan ids are kept on issue #44.
- The screenshot is cropped so no email, account name, wallet name or address is visible.
- Facts only: no tax advice and no claim about a tax outcome.
