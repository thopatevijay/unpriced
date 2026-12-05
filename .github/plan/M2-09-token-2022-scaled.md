---
title: "M2-09 · Token-2022 scaled amounts per M0-05 outcome"
milestone: "M2 · Core Loop"
labels: ["chain", "backend"]
blocked_by: ["M2-01", "M0-05"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-15"]
---

## Context

Token-2022 ScaledUiAmount mints, such as tokenized stocks, show a UI amount equal to raw × a multiplier that changes over time. A price per UI unit applied to the wrong multiplier is wrong by the size of the split or dividend. Getting this right is part of the Solana integration criterion. Until this ticket confirms the amounts, such legs stay `needs_review` "scaled_token" (B6 #14) and are never guessed.

## Scope

Follow M0-05's recorded outcome, which is posted on its issue and in `docs/recon/`.

- **If M0-05 found that historical `pre/postTokenBalances.uiTokenAmount.uiAmountString` reflects the multiplier at execution:**
  - Derive `ui_multiplier = uiAmountString / (raw / 10^decimals)` per leg.
  - Cross-check it against the mint's current config for the timeline order.
- **Otherwise:**
  - Rebuild the multiplier timeline from the mint's `ScaledUiAmountConfig` and its `UpdateMultiplier` history.
  - Use `multiplier`, `newMultiplier` and `newMultiplierEffectiveTimestamp`.
  - Compare against the event's block time, never the instruction's timestamp.
  - Read the history through the Helius adapter, as a recorded fixture in tests. Live reads in the product go through the shared bucket.
- `src/core/ledger/scaled.ts` (pure):
  - It sets `legs.ui_multiplier` for Token-2022 legs whose mint has the extension.
  - Non-scaled legs keep `null`.
- Pricing integration:
  - The unit basis follows M0-05's CoinGecko finding (per scaled UI unit or per raw unit).
  - The engine multiplies by the right amount, and the receipt shows the multiplier and its source.
  - Legs whose multiplier cannot be established keep needs_review "scaled_token".
- Fixtures: a real ScaledUiAmount mint, with one transaction before and one after a multiplier change, under `tests/fixtures/helius/scaled/`.

## Out of scope

- InterestBearing mints (the extension can't be combined with ScaledUiAmount). If seen, they stay needs_review "scaled_token", and an item is logged to BL-01.
- Token-2022 transfer fees (M2-01).

## Acceptance Criteria

- [ ] A fixture test checks two transactions on a real ScaledUiAmount mint. The transaction before the multiplier change gets the old multiplier and the one after gets the new one. The UI amounts equal the recorded explorer values; post the values on the issue.
- [ ] A Token-2022 mint without the extension gets `ui_multiplier = null`, and its pricing is unchanged (regression test against the M2-04 fixtures).
- [ ] A leg whose multiplier history is missing in the fixture stays needs_review "scaled_token" and has no price.
- [ ] The pricing test on the scaled fixture gives a value equal to UI amount × CoinGecko unit price on the basis M0-05 confirmed, and the receipt shows the multiplier.
- [ ] Amount math stays exact: the multiplier is applied as a decimal rational, never a float, until display.
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/core/ledger/scaled.ts`, the integration in `src/core/pricing/engine.ts`, and a Helius adapter method for mint multiplier history if the replay branch applies
- `tests/unit/ledger/scaled.test.ts`, `tests/fixtures/helius/scaled/*.json`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run tests/unit/ledger/scaled.test.ts tests/unit/pricing
./scripts/landing-checks.sh
```

## Handoff

- M2-06 persists `ui_multiplier` during the read and price steps.
- M2-07 shows the multiplier in the receipt drawer.
- M3-04 exporters use the UI amount.
- Post which M0-05 branch was implemented on the issue.
