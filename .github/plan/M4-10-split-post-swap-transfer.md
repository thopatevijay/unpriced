---
title: "M4-10 · Normaliser: split a post-swap transfer out of the trade leg into its own transfer_out event"
milestone: "M4 · Cleanup & Hardening"
labels: ["backend", "chain"]
blocked_by: ["M3-GATE"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10"]
---

## Context

The normaliser folds a swap and a later outgoing transfer of the received asset, in the same transaction, into one trade leg (BL-01 7468485849, found in M2-08):
- The wallet `3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj` (ground-truth set, pump.fun trader) has 4 SOL→USDC swaps like this.
- Example `4pcL2Hj856jEEXpSM9bpZuZw5TUtgsmrw4maNixxsbgTp6anZwzTHuaJApMMbZtPUKB2Nd3MCYB82ofaqJoTzEWV`:
  - the route paid out 5.657899 USDC
  - a later instruction then sent 5.543721 USDC from the wallet to another holder
  - the event's USDC trade leg is 0.114178 (the net change) instead of 5.657899
- Also `5uKNTbVYJdtJrBqdZyQjcYfo3nhzPqkgDjLwudjtR5EoJqjx89tMK66UDqNSxEprZ97vQ5QKY3dPwEyMZCQ9jPHg`: a 2-asset fill on chain shows 3 trade mints in the event, so it is flagged `multi_asset`.

The cause is in `src/core/ledger/normalise.ts`: one event per transaction (`ixIndex` 0), and trade legs are "whatever is left of the wallet's balance change per asset". A transfer to someone else in the same transaction is subtracted from the fill.

Impact today:
- none on `own_fill` (SOL↔USDC has two reference assets)
- a candle-priced trade leg on such an event values the wrong amount
- the outgoing transfer is not reported as a transfer, so the user's tax tool sees a smaller trade and no send

The eval's truth (`tests/eval/truth.ts`) already reports these swaps' real fill.

**Owner decision 2026-12-07:** accepted as a new small normaliser ticket that lands before M4-GATE. Scores on **Execution** and **Solana integration** (exact on-chain amounts).

## Scope

- `src/core/ledger/` (pure; `src/core` imports no SDK or I/O):
  - Detect an outgoing transfer of an asset the wallet received in the swap: an SPL Token / Token-2022 `transfer` / `transferChecked`, or a System `transfer` for SOL, whose source is the wallet's own account and whose destination owner is not the wallet. It must come after the swap's route instructions (top-level or inner, by instruction order) and must not belong to the route (destination is not a pool/route account the swap paid into).
    - Fee, tip, rent and platform-fee legs keep their roles (`roles.ts` runs first, as today).
  - Emit it as its own `transfer_out` event in the same transaction, `ixIndex` = that instruction's index, with one `out` leg of the transferred amount (raw u64 + decimals; Token-2022 transfer-fee rule as in M2-01).
  - The swap's trade leg for that asset becomes the route's real fill: the net change plus the transferred amount.
  - The netting invariant becomes per transaction: the sum of legs over **all** of a transaction's events equals the wallet's observed balance change per asset, fee and rent included. Extend `netting.property.test.ts`.
  - wSOL netting is unchanged: wrap/unwrap is not a transfer.
  - A transfer before the swap, or of an asset the swap did not receive, is out of this ticket's rule; it keeps today's behaviour, and a test pins it.
- `multi_asset`: re-check `5uKNTb…` after the split. If its third mint was the post-swap transfer, it becomes a 2-asset swap; otherwise it stays `multi_asset`, and the reason is recorded in the test.
- Downstream:
  - Event keys are `signature:ixIndex`. A second event per signature must flow through pricing, the fix list, the exports and the Koinly matcher (`eventKeys`) without collision. Add a test at each boundary that keys events.
  - Price the new `transfer_out` leg by the normal chain; USDC transfers use `stable_reference`.
- Fixtures: the cases come from existing recordings (`tests/fixtures/helius/pumpfun-trader/full-p2.json`, the ground-truth manifest). Add a named case under `tests/fixtures/helius/cases/` for `4pcL2Hj8…` and one for `5uKNTb…`. No new live Helius calls are needed.
- Re-run `pnpm eval:accuracy`, regenerate `docs/evidence/accuracy.md`, and update `tests/unit/ledger/normalise.ground-truth.test.ts` expectations.

## Out of scope

- Transfers inside the route itself (route hops, platform fees): already handled by M2-01's roles.
- Classifying the destination (own other wallet vs third party): the event is a plain `transfer_out`.
- A new event kind or leg role: not needed (`transfer_out` exists); if one turns out to be needed, write an ADR first.

## Acceptance Criteria

- [ ] `4pcL2Hj8…` normalises to a swap with a USDC trade leg of exactly 5.657899 (raw `5657899`, 6 decimals) and a separate `transfer_out` event of exactly 5.543721 USDC at the transfer's instruction index; the other 3 SOL→USDC swaps of `3v1tQu…` match their truth fill (`pnpm vitest run tests/unit/ledger`)
- [ ] The per-transaction netting invariant holds over all events of every fixture transaction (property test extended)
- [ ] `5uKNTb…`'s `multi_asset` outcome after the split is asserted, with the reason in the test
- [ ] A transfer before the swap, a wSOL unwrap, and a platform-fee leg keep today's output (regression tests)
- [ ] Two events with one signature flow through pricing, the fix list, exports and the Koinly matcher without key collision (tests at each boundary)
- [ ] `pnpm eval:accuracy` passes every threshold, none changed; ratio exactness stays 100%; before/after numbers posted on the issue and in `docs/evidence/accuracy.md`
- [ ] `git diff origin/main -- tests/eval/accuracy.ts | grep -E '^[-+].*THRESHOLDS'` prints nothing

## Deliverables

- `src/core/ledger/normalise.ts` (and helpers) + tests
- `tests/fixtures/helius/cases/` entries for the two signatures
- Downstream key tests in pricing, fix list, exports, Koinly matcher
- Regenerated `docs/evidence/accuracy.md`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run tests/unit/ledger src/core/pricing src/core/exports
pnpm run typecheck && pnpm run lint
env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm eval:accuracy
# thresholds are never lowered
! git diff origin/main -- tests/eval/accuracy.ts | grep -E '^[-+].*THRESHOLDS' || exit 1
# src/core stays free of framework, SDK and I/O
pnpm exec eslint src/core/ledger
```

## Handoff

- **M4-06** e2e replay: the hero wallet's events may gain `transfer_out` events. Update the expected counts there.
- **M4-GATE** runs the accuracy eval as part of the full landing checks.
- **M5-02** may cite the regenerated accuracy numbers only.
- Update BL-01 7468485849 to fixed with this PR.
