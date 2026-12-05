---
title: "M0-05 · Token-2022 ScaledUiAmount recon: historical uiAmount vs multiplier; CoinGecko unit basis"
milestone: "M0 · Recon & Bootstrap"
labels: ["recon", "chain"]
blocked_by: ["M0-03"]
estimate: "3h"
resources: ["HELIUS", "COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-14", "P-15"]
---

## Context

Tokenized assets on Token-2022 use the ScaledUiAmount extension: the raw balance never changes but
the displayed amount is multiplied, and the multiplier changes over time. Pricing such a trade
with the wrong multiplier is a wrong number, which breaks "no fabricated results" and **Solana
integration** credibility. The docs do not say whether stored transaction meta
(`pre/postTokenBalances.uiTokenAmount.uiAmountString`) reflects the multiplier in force at
execution, nor whether CoinGecko prices a scaled or a raw unit (`docs/research/notes/kickoff-stack.md`
§2.4). M2-09 is built to whichever answer this recon finds; until verified, such legs are
`needs_review` "scaled token".

## Scope

1. Find a real mainnet ScaledUiAmount mint whose multiplier has changed at least once (read the
   mint's `ScaledUiAmountConfig` with `@solana/kit` 8.6 + `@solana-program/token-2022` 0.20.2; find
   `UpdateMultiplier` transactions via Helius gTFA on the mint/authority).
2. Pick ≥ 2 historical transfers or swaps of it: one before and one after a multiplier change.
3. For each: compare `uiTokenAmount.amount`, `decimals`, `uiAmountString` in the stored meta against
   raw / 10^decimals × (the multiplier active at that `blockTime`, per the rule
   `blockTime >= newMultiplierEffectiveTimestamp ? newMultiplier : multiplier`).
4. Decide: (a) meta already reflects the multiplier at the time → use it; or (b) it reflects today's
   multiplier / none → replay `UpdateMultiplier` history by `blockTime`.
5. CoinGecko unit basis: for the same mint, compare a CoinGecko pool trade's token amount with the
   on-chain raw and UI amounts of the same signature (use M0-04 fixtures if the mint is covered; if
   not, at most a few live calls, counted against the COINGECKO budget and noted in BL-01 since the
   plan gives this ticket only `HELIUS`).
6. Record the transactions and mint account as fixtures in `tests/fixtures/helius/token2022-scaled/`
   with a manifest; a replay test asserts the chosen rule reproduces each recorded amount.

Findings to gitignored `docs/recon/token2022-scaled.md`; the decision and its evidence (signatures,
slots, both amounts, the multiplier timeline) to `docs/evidence/token2022-scaled-ui-amount.md`.

## Out of scope

- Implementing scaled-amount handling in the normaliser: M2-09
- Any other Token-2022 extension (transfer fee handling is M2-01; confidential transfer is excluded by ADR 0008)
- Close-account behaviour: M4-02

## Acceptance Criteria

- [ ] `docs/evidence/token2022-scaled-ui-amount.md` names the mint, ≥ 2 signatures straddling a multiplier change, and states decision (a) or (b) with the recorded numbers
- [ ] The CoinGecko unit basis (scaled vs raw) is stated with the matched trade, or logged as unverified in BL-01 with `needs_review` "scaled token" as the default
- [ ] Fixtures under `tests/fixtures/helius/token2022-scaled/` replay offline, and the replay test reproduces each recorded UI amount from raw + rule
- [ ] No key in any fixture or doc

## Deliverables

- `tests/fixtures/helius/token2022-scaled/*.json`, `manifest.json`, `scaled.test.ts`
- `docs/evidence/token2022-scaled-ui-amount.md` (tracked), `docs/recon/token2022-scaled.md` (gitignored)

## Validation Gate

```bash
set -e
test -s tests/fixtures/helius/token2022-scaled/manifest.json
env -u HELIUS_API_KEY -u COINGECKO_API_KEY pnpm vitest run tests/fixtures/helius/token2022-scaled
grep -qE 'decision.*\((a|b)\)|Decision: ?\(?(a|b)' docs/evidence/token2022-scaled-ui-amount.md
grep -ciE '[1-9A-HJ-NP-Za-km-z]{87,88}' docs/evidence/token2022-scaled-ui-amount.md   # signatures cited, expect >= 2
git check-ignore -q docs/recon/token2022-scaled.md
./scripts/check-no-secrets.sh
```

## Handoff

- **M2-09** implements decision (a) or (b) from `docs/evidence/token2022-scaled-ui-amount.md` and reuses these fixtures.
- **M2-04 / M2-05** need the CoinGecko unit basis to multiply the right amount by the price.
