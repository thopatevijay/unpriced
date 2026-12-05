---
title: "M0-03 · Helius recon + integration spike: gTFA on Free, history depth, pre-flight count, 5 real wallets → fixtures"
milestone: "M0 · Recon & Bootstrap"
labels: ["recon", "blocker-risk", "chain"]
blocked_by: ["M0-00"]
estimate: "4h"
resources: ["HELIUS"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-15", "P-28"]
---

## Context

The RPC ledger is the system of record for a wallet's own transactions (ADR 0004). Everything the
product prices starts here, so this is the largest **Execution** and **Solana integration** risk:
if `getTransactionsForAddress` (gTFA) is not callable on Helius Free, the history reader is blocked
until the owner buys Developer ($49/month). This spike answers that on day 1 with a live key, and
records real responses as fixtures so M1-03, M2-01 and every test after them replay real data
instead of mocks (data policy: no mocks).

## Scope

1. **gTFA on Free**: call gTFA with `transactionDetails: "signatures"` and `"full"`,
   `filters.tokenAccounts: "balanceChanged"`, on the Free key. Record success or the exact error
   envelope. If blocked: log to BL-01 (`assumption-wrong`), comment the owner decision
   ($49 Developer, pre-decided in M0-00) on M0-00, and continue the rest of the spike on whatever
   plan is active.
2. **Pre-flight count**: signatures mode, `limit: 1000`, paging by `paginationToken`; measure
   calls and time to count a wallet's transactions before any CoinGecko call.
3. **History depth**: for a wallet active before Dec 2022 (slot 111,491,819), confirm what
   `balanceChanged` returns before that slot, so `history_coverage = pre-Dec-2022 gap` is defined
   from evidence.
4. **5 real public mainnet wallets**, chosen to cover: a pump.fun memecoin trader (bonding-curve and
   graduated buys), a Jupiter multi-hop router user, a wallet with pre-Dec-2022 history, a wallet
   holding a Token-2022 mint, and a large wallet (≥ 5k transactions). Record each wallet's total
   transaction count to validate the wallet-size assumption (median 500, p95 5k).
5. **Credit cost** per call type (Helius dashboard / response headers), failed calls free or not,
   and the 10 RPS limit's 429 envelope (one deliberate burst against a single small wallet).
6. **Recording**: `scripts/spikes/record-helius.ts` writes responses to `tests/fixtures/helius/`
   with a `manifest.json` per wallet (method, params, recordedAt, slot range, credits). The request
   URL is stored **without** the API key; a vitest guard fails if any fixture contains the key
   pattern `api-key=` or the value of `HELIUS_API_KEY`. Trim full-mode pages to what tests need
   (keep at least one full page per wallet).
7. A replay test `tests/fixtures/helius/fixtures.test.ts` that parses every recorded page with a
   zod schema of the gTFA response (the schema M1-03 will reuse).

Findings go to gitignored `docs/recon/helius.md`. Anything code will cite (gTFA availability on
Free, pre-Dec-2022 behaviour, credit cost, pagination token format, error envelope) goes to
`docs/evidence/helius-gtfa.md` with the date and the request (no key).

## Out of scope

- The history reader with checkpoints and `history_coverage`: M1-03
- Event normalisation (legs, fees, wSOL netting): M2-01
- Token-2022 ScaledUiAmount history: M0-05 (this ticket only picks the wallet/mint it needs)
- Buying Helius Developer (owner, via M0-00's decision)

## Acceptance Criteria

- [ ] `docs/evidence/helius-gtfa.md` states, with the dated request, whether gTFA works on the active plan in both modes
- [ ] Fixtures exist for 5 wallets, each with `manifest.json` and at least one signatures page and one full page
- [ ] The wallet-size table (5 counts) is in `docs/evidence/helius-gtfa.md`, with the assumption confirmed or corrected (log a correction to BL-01)
- [ ] The pre-Dec-2022 behaviour of `balanceChanged` is shown by a recorded response
- [ ] Credit cost per call type and the 429/error envelope are recorded
- [ ] `pnpm test tests/fixtures/helius` passes with no network and no `HELIUS_API_KEY` set
- [ ] No fixture contains the key (`./scripts/check-no-secrets.sh` and the vitest guard pass)

## Deliverables

- `scripts/spikes/record-helius.ts`
- `tests/fixtures/helius/<wallet-label>/*.json`, `tests/fixtures/helius/<wallet-label>/manifest.json`, `tests/fixtures/helius/fixtures.test.ts`
- `docs/evidence/helius-gtfa.md` (tracked), `docs/recon/helius.md` (gitignored)

## Validation Gate

```bash
set -e
ls -d tests/fixtures/helius/*/ | wc -l                          # expect >= 5
for d in tests/fixtures/helius/*/; do test -s "$d/manifest.json" || { echo "no manifest: $d"; exit 1; }; done
env -u HELIUS_API_KEY -u SOLANA_RPC_URL pnpm vitest run tests/fixtures/helius
! grep -rl 'api-key=' tests/fixtures/helius || exit 1
grep -qiE 'free' docs/evidence/helius-gtfa.md && grep -qi 'balanceChanged' docs/evidence/helius-gtfa.md
git check-ignore -q docs/recon/helius.md
./scripts/check-no-secrets.sh
```

## Handoff

- **M0-05** needs the Token-2022 wallet/mint picked here and its fixtures.
- **M1-03** reuses the zod schema, the pagination token format, the pre-flight method and the credit figures.
- **M2-01** builds a fixture test per edge case from these pages; it needs the wallet labels and what each wallet covers (in the manifest).
- **M2-08** picks ground-truth swaps from these wallets.
- **M0-00 / owner**: if gTFA is blocked on Free, the $49 purchase is due now.
