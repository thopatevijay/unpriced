---
title: "M4-02 · Close-empty-accounts planner: allowlist, exclusions, batching; LiteSVM tests"
milestone: "M4 · Cleanup & Hardening"
labels: ["chain", "critical"]
blocked_by: ["M4-01"]
estimate: "5h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10"]
---

## Context

Pillar 5 (wallet cleanup) gives a newcomer a concrete win: rent locked in empty token accounts comes
back to their wallet. It is the product's signed Solana action and scores on **Solana integration**.
"Close accounts" flows are a known drainer pattern, so the safety rules in **ADR 0008** are the
spec and are followed exactly: close **zero-balance** accounts only, never burn, a fixed instruction
allowlist, sequential signing, and the user's wallet as the only signer. Agents never sign mainnet
transactions.

## Scope

- `src/core/cleanup/` (pure):
  - `planClose(accounts, owner)`, taking fresh account states (program, mint, amount, owner,
    closeAuthority, state, extensions, withheld amount, lamports).
  - **Candidates:** amount = 0 and the owner equals the scanned wallet.
  - **Excluded, each with a reason shown to the user:** non-zero balance, wSOL (native mint),
    frozen accounts, a `closeAuthority` other than the owner, and accounts with the
    confidential-transfer extension.
  - Token-2022 accounts with withheld transfer fees get `harvestWithheldTokensToMint` before
    `closeAccount`.
  - Output: `CloseAccountPlan` (accounts, lamports per account, total, batches).
  - `validateInstructions(ixs, owner)`, the allowlist exactly:
    - `closeAccount` with destination = authority = owner
    - `harvestWithheldTokensToMint`
    - ComputeBudget (`setComputeUnitLimit` / `setComputeUnitPrice`)
    - Anything else rejects the whole plan.
- `src/adapters/solana/cleanup-tx.ts` (browser-safe, `@solana/kit`, `@solana-program/token`
  0.18, `@solana-program/token-2022` 0.20.2):
  - builds one versioned transaction per batch from a plan and a blockhash
  - the compute limit comes from simulation
  - runs `validateInstructions` on every built transaction before returning it
  - the batch size is the largest count that fits the 1232-byte limit with both programs mixed,
    re-measured here (the old "≤ 20" is not assumed)
- `POST /api/scans/:id/cleanup-plan`:
  - reads the owner's current token accounts (SPL Token and Token-2022) server-side through the
    Helius adapter and the shared bucket
  - returns the plan and the exclusions; zod-validated; `{code,message}` errors
  - never builds or signs a transaction server-side
- LiteSVM tests (`litesvm` 1.6.3, real SPL Token and Token-2022 programs) in `tests/chain/`, run by
  `pnpm test:chain` (the script name `landing-checks.sh` already calls). Cases:
  1. empty SPL account closes and the rent goes to the owner
  2. empty Token-2022 account with a withheld fee: harvest, then close, succeeds
  3. a non-zero account is excluded (and closing it directly fails with 0xb, which proves why)
  4. wSOL, frozen, foreign closeAuthority and confidential-transfer accounts are excluded
  5. a tampered transaction (destination ≠ owner, or an injected transfer) is rejected by
     `validateInstructions`
  6. a full batch at the measured size lands
- Test keypairs are generated in-process in LiteSVM. No mainnet anything.

## Out of scope

- The cleanup UI, simulation display, sequential wallet signing and the devnet proof: M4-03.
- Burning tokens or closing accounts with a balance: never (ADR 0008, PROJECT.md §9).

## Acceptance Criteria

- [ ] `pnpm test:chain` passes all six LiteSVM cases
- [ ] Unit tests of `planClose` cover every exclusion reason and the lamports total (`pnpm vitest run src/core/cleanup`)
- [ ] `validateInstructions` rejects every non-allowlisted instruction in a table-driven test (including Token `transfer`, `burn`, `setAuthority`, and System `transfer`)
- [ ] The measured batch size and the byte size of a full batch are posted on the issue and set as a constant with a comment
- [ ] `POST /api/scans/:id/cleanup-plan` returns the plan for a replayed fixture of a real wallet with empty accounts (route test)
- [ ] `grep -rnE "getBurn[A-Za-z]*Instruction|signTransaction|Keypair|secretKey" src/core/cleanup src/adapters/solana src/app/api` prints nothing (tests excluded)

## Deliverables

- `src/core/cleanup/` + tests
- `src/adapters/solana/cleanup-tx.ts`
- `src/app/api/scans/[id]/cleanup-plan/route.ts`
- `tests/chain/` LiteSVM tests and the `test:chain` script
- `tests/fixtures/helius/cleanup/` (token-account fixtures)

## Validation Gate

```bash
set -euo pipefail
pnpm test:chain
pnpm vitest run src/core/cleanup src/app/api/scans
pnpm run typecheck && pnpm run lint
! grep -rnE "getBurn[A-Za-z]*Instruction|signTransaction|Keypair|secretKey" src/core/cleanup src/adapters/solana src/app/api --include='*.ts' | grep -v '\.test\.ts' || exit 1
```

## Handoff

- **M4-03** uses `cleanup-tx.ts` and the plan endpoint unchanged, and the devnet proof script reuses the same builder.
- **M4-04** cites the allowlist and exclusions in the STRIDE doc.
- **M4-GATE** runs `pnpm test:chain`.
