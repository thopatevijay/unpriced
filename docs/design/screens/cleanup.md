# Screen: cleanup (close empty token accounts)

Route `/scan/[id]/cleanup`. Built in M4-03 on M4-02's planner. Rules per ADR 0008: zero-balance
accounts only, instruction allowlist, simulate first, sign one transaction at a time, connected
wallet must equal the scanned wallet. Unpriced never burns tokens and never closes an account that
holds a balance; there is no destructive button style in the system.

## Purpose and five-second message

**Your wallet has empty token accounts holding a small SOL deposit each. Close them to get that SOL
back. Only empty accounts. Nothing is sold or burned.**

## Layout

**375 (base)**
```
H1 "Get back SOL from empty accounts" (serif 2xl)
"Only empty accounts. Nothing is sold or burned."
WalletGate: [Connect wallet] / connected address + match state
Summary: {count} empty accounts · {sol} SOL to get back      (double-ruled total)
Account list (cards): token · address (copy) · lamports
▸ {excluded} accounts left alone (why)                       (disclosure)
Steps (ordered): 1 Simulate  2 Sign batches
[Simulate]
Batch progress (after simulate): Batch 1 of 3 … per batch status + Solscan link
Attribution
```
**768 (`md:`)**: the account list is a table (Token · Account · SOL deposit (lamports) · Status);
summary and wallet gate side by side above it.
**1440 (`lg:` from 1024)**: two columns: left (7/12) account table and excluded list; right (5/12)
sticky action panel: wallet gate, total, Simulate / Sign, batch progress.

## Components

- `WalletGate`: Connect wallet (Wallet Standard). When connected, shows the connected address and a
  match line with icon: match (`status-success`, "This is the scanned wallet") or mismatch
  (`status-error`, "This is not the scanned wallet. Signing is off."). Signing controls are disabled
  with that visible reason until they match.
- `CloseSummary`: count and total SOL to get back, the total under the double rule.
- `AccountList`: per account the sanitised symbol or token address, the account address
  (middle-truncated, copy), lamports (exact integer) and SOL (formatted); status column after
  simulate: "Ready", "Changed since planning" (warning icon; removed from the batch), "Closed"
  (check), "Not closed" (error icon + reason).
- `ExcludedList` (collapsed): accounts left alone, grouped by plain reason: holds a balance;
  wrapped SOL; frozen; another program controls closing; confidential transfers.
- `StepList`: 1 Simulate, 2 Sign batches (a real sequence).
- `SimulateButton` (primary): re-reads state, builds batches, simulates; shows lamports per account
  and the total that simulation confirmed.
- `BatchRunner`: "Sign batch {n} of {total}" (primary). After each signature: "Confirming…" then
  "Closed {count} accounts" with a Solscan link. A rejected or failed batch stops the sequence.
- `Attribution` (prices on the page come from CoinGecko only if a fiat equivalent is shown; SOL
  amounts come from Solana).

## States

| State | What the user sees |
|---|---|
| loading | Plan request: headings present, list rows "Loading…", Simulate disabled with "Loading your empty accounts…". |
| empty | No empty accounts: "This wallet has no empty token accounts. Nothing to close." The excluded list still shows, if any, so the user sees why other accounts are not listed. |
| error | Plan or simulate fails: error banner "Couldn't simulate the closes. Nothing was sent. Try again." Wallet rejected the request: "You declined batch {n} in your wallet. Nothing was sent for it; batches already closed stay closed." with "Sign batch {n} again". Send failed: "Batch {n} wasn't confirmed. Check it on Solscan before trying again." Wallet mismatch: the gate's error line, signing disabled. |
| no fee SOL | The simulation fails because the wallet cannot pay the network fee (`InvalidAccountForFee`, `AccountNotFound`, `InsufficientFundsForFee`; no close ran). Warning banner "This wallet has no SOL to pay the network fee" with "Closing accounts costs a small network fee, paid in SOL by this wallet. The deposits come back only after that. Add a little SOL to this wallet, then simulate again. Nothing was sent." The "Simulation confirms…" line is hidden when no account is ready, and each account reads "Not closed: this wallet has no SOL for the network fee". Step 2 shows no Sign button, only "Nothing to sign yet. Add a little SOL to this wallet, then simulate again." (this reason replaces the wallet reasons, since no wallet step would unlock anything). |
| partial | Some batches closed, then stopped: "{closed} of {count} accounts closed. {sol} SOL back so far." Closed accounts are never retried; the next run starts from fresh state. Accounts that changed since planning are listed with "Changed since planning" and skipped. |
| success | All batches confirmed: "{count} accounts closed. {sol} SOL is back in your wallet." with each batch's Solscan link. Total uses the double rule. |
| offline | Simulate and Sign disabled with "You're offline. Nothing will be sent until you reconnect." A batch in flight shows "Waiting for confirmation…" and checks status on reconnect. |

## Interactions and keyboard path

Tab order: Connect wallet (or Disconnect) → excluded-list disclosure → account list copy buttons →
Simulate → Sign batch {n} → Solscan links → footer.
- Simulate must run before signing; the Sign button stays disabled with "Simulate first" next to it.
- Signing is one wallet prompt per batch (no "sign all"). After each confirmation focus moves to the
  next "Sign batch" button, and the status line announces the result.
- Leaving the page mid-sequence asks the browser to confirm ("Batches not yet signed will not be
  sent.").
- Mobile: Wallet Standard works inside wallet in-app browsers; on a mobile browser without a wallet,
  Connect explains "Open this page in your wallet app's browser to connect."

## Copy

| Key | English |
|---|---|
| `cleanup.title` | Get back SOL from empty accounts |
| `cleanup.promise` | Only empty accounts. Nothing is sold or burned. |
| `cleanup.explain` | Every token account holds a small SOL deposit. When the account is empty, closing it returns that deposit to your wallet. |
| `cleanup.wallet.connect` | Connect wallet |
| `cleanup.wallet.match` | This is the scanned wallet. |
| `cleanup.wallet.mismatch` | This is not the scanned wallet. Signing is off. Connect {short} to continue. |
| `cleanup.wallet.mobile` | Open this page in your wallet app's browser to connect. |
| `cleanup.summary.count` | {count, plural, one {# empty account} other {# empty accounts}} |
| `cleanup.summary.total` | {sol} SOL to get back |
| `cleanup.col.token` | Token |
| `cleanup.col.account` | Account |
| `cleanup.col.deposit` | SOL deposit (lamports) |
| `cleanup.col.status` | Status |
| `cleanup.status.ready` | Ready |
| `cleanup.status.changed` | Changed since planning |
| `cleanup.status.closed` | Closed |
| `cleanup.status.notClosed` | Not closed: {reason} |
| `cleanup.status.simFailed` | the simulation failed |
| `cleanup.status.noFeeSol` | this wallet has no SOL for the network fee |
| `cleanup.excluded.toggle` | {count, plural, one {# account left alone} other {# accounts left alone}} |
| `cleanup.excluded.balance` | Holds a balance |
| `cleanup.excluded.wsol` | Wrapped SOL (unwrap it in your wallet instead) |
| `cleanup.excluded.frozen` | Frozen by the token's issuer |
| `cleanup.excluded.closeAuthority` | Another program controls closing it |
| `cleanup.excluded.confidential` | Uses confidential transfers |
| `cleanup.step.simulate` | Simulate |
| `cleanup.step.sign` | Sign batches |
| `cleanup.simulate.button` | Simulate |
| `cleanup.simulate.first` | Simulate first |
| `cleanup.simulate.result` | Simulation confirms {sol} SOL back from {count} accounts. |
| `cleanup.simulate.noFeeSol` | This wallet has no SOL to pay the network fee |
| `cleanup.simulate.noFeeSolBody` | Closing accounts costs a small network fee, paid in SOL by this wallet. The deposits come back only after that. Add a little SOL to this wallet, then simulate again. Nothing was sent. |
| `cleanup.sign.button` | Sign batch {n} of {total} |
| `cleanup.sign.noFeeSol` | Nothing to sign yet. Add a little SOL to this wallet, then simulate again. |
| `cleanup.sign.confirming` | Confirming… |
| `cleanup.sign.closed` | Closed {count} accounts |
| `cleanup.loading` | Loading your empty accounts… |
| `cleanup.empty` | This wallet has no empty token accounts. Nothing to close. |
| `cleanup.error.simulate` | Couldn't simulate the closes. Nothing was sent. Try again. |
| `cleanup.error.rejected` | You declined batch {n} in your wallet. Nothing was sent for it; batches already closed stay closed. |
| `cleanup.error.rejected.retry` | Sign batch {n} again |
| `cleanup.error.unconfirmed` | Batch {n} wasn't confirmed. Check it on Solscan before trying again. |
| `cleanup.partial` | {closed} of {count} accounts closed. {sol} SOL back so far. |
| `cleanup.success` | {count} accounts closed. {sol} SOL is back in your wallet. |
| `cleanup.offline` | You're offline. Nothing will be sent until you reconnect. |
| `cleanup.leave.confirm` | Batches not yet signed will not be sent. |

The storyboard's "Close 14 empty accounts" is a copy pattern; real counts come from the user's scan.
The devnet proof (M4-03) writes its measured numbers to `docs/evidence/devnet-close.md`.

## Accessibility notes

- Disabled Sign and Simulate buttons always have a visible reason next to them, linked with
  `aria-describedby`.
- Status per account uses icon + word; "Closed" is never only a green tint.
- Batch results are announced in an `aria-live="polite"` region; failures use `role="alert"` once.
- Lamports are exact integers in tabular figures; SOL values are formatted from lamports with bigint
  arithmetic, never floats.
- 44 px targets for Connect, Simulate and Sign at every width (signing is consequential).
- Focus never lands on the wallet's own popup; when it closes, focus returns to the Sign button or
  the status line.
