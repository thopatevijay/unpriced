---
title: "M4-03 · Cleanup UI: connect, wallet == scanned, simulate, lamports per account, sequential signing; devnet proof"
milestone: "M4 · Cleanup & Hardening"
labels: ["frontend", "chain"]
blocked_by: ["M4-02"]
estimate: "5h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-08", "P-10", "P-25", "P-32"]
---

## Context

Storyboard scene 1:55–2:25: "Close 14 empty accounts: simulate → wallet signs → rent reclaimed". This
is the user-signed Solana moment for **Solana integration** and **Design and demo**. It follows
**ADR 0008** exactly:
- fresh state at sign time
- simulation showing lamports per account
- signing one transaction at a time (not `signAllTransactions` in one prompt), each with a fresh blockhash
- the connected wallet must equal the scanned wallet

Proof comes from a **devnet run with test keypairs**. An agent never signs or sends a mainnet
transaction; on mainnet only the user signs, in their own wallet.

## Scope

- `src/app/scan/[id]/cleanup/`:
  - Wallet connection through `@solana/react` + `@solana/kit-plugin-wallet` (Wallet Standard).
  - Guard: if the connected wallet ≠ the scanned wallet, signing is disabled and a plain message
    explains why.
  - Plan view from `POST /api/scans/:id/cleanup-plan`:
    - candidate accounts (mint, sanitised symbol, lamports each)
    - excluded accounts collapsed, with plain reasons
    - the total SOL to reclaim
    - the copy: "Only empty accounts. Nothing is sold or burned."
  - "Simulate" re-fetches state, builds the batches (`cleanup-tx.ts`) and runs `simulateTransaction`
    via `/api/rpc`. It shows lamports reclaimed per account and flags any account whose state changed
    since planning.
  - "Close accounts" works batch by batch:
    1. fresh blockhash
    2. rebuild and re-validate
    3. the wallet signs one transaction
    4. send through the wallet's own send path; `/api/rpc` has no send method
    5. confirm via `getSignatureStatuses`
    6. next batch
  - Progress per batch, and an explorer link per signature. A rejected or failed batch stops the
    sequence with a clear state; already-closed accounts are not retried.
  - Empty state (no empty accounts), loading, and error states per `docs/design/`.
- `scripts/devnet-close-proof.ts` (`pnpm proof:devnet-close -- --keypair <path>`):
  - **refuses to run unless the RPC's genesis hash is devnet's**
  - takes the test keypair path (`~/.config/solana/unpriced-*.json`, never in the repo) and a devnet
    RPC URL as arguments
  - airdrops or uses existing devnet SOL
  - creates ≥ 3 SPL and ≥ 2 Token-2022 empty accounts (one with a withheld transfer fee), plus one
    non-zero account and one frozen account
  - runs the same `planClose` → `cleanup-tx.ts` → sequential sign/send code path used by the UI, with
    the keypair as the signer
  - asserts the candidates closed, the excluded accounts untouched, and the lamports reclaimed equal
    the simulated total
  - writes signatures and numbers to `docs/evidence/devnet-close.md`

## Out of scope

- The planner, allowlist, batching and LiteSVM tests: M4-02.
- Any mainnet transaction by an agent: never. A mainnet run is done only by the owner, in their
  wallet, for the video (M5-03).

## Acceptance Criteria

- [ ] Component tests: wallet ≠ scanned disables signing; changed state after planning is flagged; a rejected signature stops the sequence (`pnpm vitest run "src/app/scan/[id]/cleanup"`)
- [ ] A sequencing test asserts one signing prompt per batch and a new blockhash per batch
- [ ] `pnpm proof:devnet-close -- --keypair ~/.config/solana/unpriced-devnet.json --rpc https://api.devnet.solana.com` succeeds; `docs/evidence/devnet-close.md` lists the devnet signatures (explorer links with `?cluster=devnet`), accounts closed, accounts excluded, lamports simulated vs reclaimed (equal)
- [ ] The script exits non-zero against a mainnet RPC URL before building anything (genesis-hash guard test)
- [ ] The UI shows lamports per account that match the simulation (component test from replayed simulation fixtures)
- [ ] `ui-reviewer` passes against `docs/design/`

## Deliverables

- `src/app/scan/[id]/cleanup/` + component tests
- `scripts/devnet-close-proof.ts` and the `proof:devnet-close` script
- `docs/evidence/devnet-close.md`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run "src/app/scan/[id]/cleanup"
pnpm run typecheck && pnpm run lint
# mainnet guard: must refuse (no keypair needed for the refusal)
if pnpm -s proof:devnet-close -- --keypair /dev/null --rpc https://api.mainnet-beta.solana.com >"$TMPDIR/m4-03-guard.log" 2>&1; then
  echo "guard failed: ran against mainnet"; exit 1; fi
grep -qi "devnet" "$TMPDIR/m4-03-guard.log"
# devnet proof (test keypair only)
pnpm -s proof:devnet-close -- --keypair "$HOME/.config/solana/unpriced-devnet.json" --rpc https://api.devnet.solana.com
grep -q "cluster=devnet" docs/evidence/devnet-close.md
! grep -qi "mainnet" docs/evidence/devnet-close.md || exit 1
```

## Handoff

- **M4-06** covers the cleanup screen up to "Simulate" in the keyless e2e (signing is proven here and in LiteSVM).
- **M4-GATE** re-runs the devnet proof.
- **M5-02** cites `docs/evidence/devnet-close.md` in "How Solana is used"; **M5-03** (owner) records the signing scene in the owner's own wallet.
