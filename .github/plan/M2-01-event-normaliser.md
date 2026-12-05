---
title: "M2-01 · Event normaliser: legs, fees/tips/rent, wSOL netting, failed tx, non-signer, transfer fee, spam; a fixture per case"
milestone: "M2 · Core Loop"
labels: ["backend", "chain", "critical"]
blocked_by: ["M1-GATE"]
estimate: "7h"
resources: ["HELIUS"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-15"]
---

## Context

An own-fill price is only exact if the swap's reference amount excludes fees, tips, rent and platform fees, and if wSOL intermediates are netted (B6 #3, #4, #23). This is where the Solana integration does real work. A wrong leg is a fabricated price, which is a disqualifier. The demo's "1.2M tokens for 0.48 SOL" must be the true swap amount, not the wallet's total SOL change.

## Scope

`src/core/ledger/normalise.ts` gets the full rule set. It is pure, uses bigint throughout, and replaces the M1-03 minimal version with the same signature.

- **Event kinds:** `swap`, `transfer_in`, `transfer_out`, `airdrop_like`, `fee`, `tip`, `rent_deposit`, `rent_refund`, `close`, `failed_tx` and `spam`.
  - A transaction may produce several events, keyed by `ix_index`.
- **Leg roles:** `trade`, `fee`, `tip`, `rent` and `platform_fee`.
  - Fee: `meta.fee`, only when the wallet is the fee payer.
  - Tip: a SOL transfer to a known Jito tip account. The list lives in `src/core/ledger/tip-accounts.ts` with its source cited.
  - Rent: ATA creation and close lamports.
  - Platform fee: a transfer to a non-pool fee account inside the swap instruction, identified from the instruction's accounts.
- **wSOL:**
  - Fold wSOL (`So11111111111111111111111111111111111111112`) and SOL into one reference asset.
  - Opening and closing the wSOL ATA inside the same transaction folds into `rent_deposit` / `rent_refund` net zero, never a trade.
- **Edge legs (B6 #23):**
  - Failed transaction → one `failed_tx` event with only the fee leg.
  - Non-signer fill (wallet is not the fee payer, e.g. a keeper-filled limit order or DCA) → no fee leg.
  - Token-2022 transfer fee → the leg holds the amount actually received, with `notes.transfer_fee` = the withheld amount.
  - wSOL ATA open/close folded.
  - `rent_deposit` and `rent_refund` kinds.
- **Multi-asset:**
  - A swap with more than 2 net mints after wSOL netting stays a `swap`, flagged `multi_asset`.
  - M2-05 maps the flag to needs_review "multi_asset".
- **Spam:**
  - Rule: an unsolicited inbound transfer is spam when all of these hold:
    - the wallet did not sign the transaction
    - the mint was not previously held by the wallet
    - the mint's name or symbol contains a URL or a non-printable/homoglyph pattern, or the amount came with no market (decided later)
  - The rule is documented in `src/core/ledger/spam.ts`.
  - Spam events are kept but excluded from pricing by default.
- **Invariant:** for every transaction, the sum of legs per mint equals the wallet's observed balance delta, with fee and rent included. It is checked by a property test over every fixture.
- **Fixtures:**
  - One real mainnet transaction per case under `tests/fixtures/helius/cases/<case>.json`, each with a README line giving the signature and why it was chosen.
  - Cases come from the M0-03 recordings. A case missing from them is recorded with the M0-03 recorder (≤ 20 Helius calls in total; post the credits used).

## Out of scope

- Prices for any leg (M2-04, M2-05).
- Token-2022 ScaledUiAmount multipliers (M2-09).
- Sanitising symbols for display and CSV (M4-04, M3-04). This ticket only reads metadata to classify spam, and identifies tokens by mint.

## Acceptance Criteria

- [ ] There is one passing fixture test per case, each asserting the exact legs (mint, raw amount, direction, role) and the kind:
  - a plain SOL→token swap
  - a token→SOL swap
  - a token→token swap
  - a swap with a Jito tip
  - a swap with a platform fee
  - a failed transaction
  - a non-signer fill
  - a Token-2022 transfer-fee receive
  - a wSOL ATA open/close inside a swap
  - an ATA creation (`rent_deposit`)
  - an account close (`rent_refund` / `close`)
  - a multi-hop with more than 2 net mints (`multi_asset`)
  - an airdrop
  - a spam transfer
  - a plain SOL transfer in and out
- [ ] For each swap fixture, the `trade`-role reference leg equals the amount moved by the swap instruction. It is checked against the instruction's inner transfers, not against the wallet's SOL delta.
- [ ] The netting invariant property test passes for every transaction in all 5 M0-03 wallets plus every case fixture.
- [ ] No `number` arithmetic is applied to amounts. An ESLint rule or a test checks `src/core/ledger` for `parseFloat` / `Number(` on amount fields.
- [ ] Re-reading the M1 production wallet's fixtures yields the same event count as M1-03, or the difference is explained per kind on the issue.
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/ledger/{normalise.ts,roles.ts,wsol.ts,spam.ts,tip-accounts.ts}`
- `tests/unit/ledger/normalise.cases.test.ts`, `tests/unit/ledger/netting.property.test.ts`
- `tests/fixtures/helius/cases/*.json` + `tests/fixtures/helius/cases/README.md`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run tests/unit/ledger
ls tests/fixtures/helius/cases/*.json | wc -l    # ≥ 15
! grep -nE "parseFloat|Number\(" src/core/ledger/*.ts || exit 1
./scripts/landing-checks.sh
```

## Handoff

- M2-04 relies on `trade`-role legs, which exclude fee, tip, rent and platform fees, and on the `multi_asset` flag.
- M2-05 prices `fee`, `rent_*` and `failed_tx` legs, and reads the transfer-fee notes.
- M2-08 reuses the swap fixtures.
- M2-09 adds `ui_multiplier` on Token-2022 legs.
- Post the case list with signatures, and any Helius credits used, on the issue.
