# ADR 0008: Wallet cleanup closes empty token accounts only

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
Closing an account that holds a balance fails (0xb). A burn destroys value and may be a disposal. Drainer phishing uses "close accounts" flows.

## Decision
Close only zero-balance accounts (Token-2022: harvestWithheldTokensToMint first). Excluded: wSOL, frozen accounts, foreign closeAuthority and confidential-transfer accounts. Allowed instructions: closeAccount (destination = authority = owner), harvestWithheld, ComputeBudget. Transactions are built from fresh state, simulated (showing lamports per account), and signed sequentially. The connected wallet must equal the scanned wallet.

## Alternatives rejected
Burn-then-close of dead tokens; signAllTransactions in one prompt.

## Consequences
Cost to reverse: Low.
