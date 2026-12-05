# Evidence: Helius `getTransactionsForAddress` (gTFA) on the Free plan

Recorded 2026-12-05 (UTC) by M0-03 with `scripts/spikes/record-helius.ts`. Every response cited
here is a file under `tests/fixtures/helius/`; `tests/fixtures/helius/fixtures.test.ts` replays
them offline. Requests go to `POST https://mainnet.helius-rpc.com/` (the key travels as the
`api-key` query parameter at call time and is never recorded).

## 1. Availability on the active plan: works on Free, in both modes

The active plan is **Helius Free** (1M credits/month, 10 RPS). gTFA returned HTTP 200 with a
`result` in both modes, with `filters.tokenAccounts: "balanceChanged"`:

| Mode | Request (params[1]) | Result | Fixture |
|---|---|---|---|
| signatures | `{"transactionDetails":"signatures","sortOrder":"desc","limit":1000,"filters":{"tokenAccounts":"balanceChanged"}}` | 200, 208 items, `paginationToken: "477038862:151"` | `pumpfun-trader/signatures-p1.json` (2026-12-05T12:44Z) |
| full | `{"transactionDetails":"full","encoding":"jsonParsed","maxSupportedTransactionVersion":1,"sortOrder":"desc","limit":50,"filters":{"tokenAccounts":"balanceChanged"}}` | 200, 50 items | `pumpfun-trader/full-p1.json` (2026-12-05T12:44Z) |

Every one of the 5 wallets below has both a signatures page and a full page recorded on Free.
**Helius Developer ($49, P-28) is not needed.**

`maxSupportedTransactionVersion: 1` is required: v1 transactions are common on mainnet now
(`pumpfun-trader/full-p1.json`: 36 of 50 are version 1; `large-wallet/full-p1.json`: 48 of 50).
`pumpfun-trader/full-p2.json` holds legacy, v0 and v1 transactions on one page.

## 2. Response shape and pagination

- Envelope: `{"jsonrpc":"2.0","id":…,"result":{"data":[…],"paginationToken":"<slot>:<position>" | null}}`.
  zod schema: `src/adapters/helius/gtfa-schema.ts` (M1-03 reuses it).
- signatures item: `signature, slot, transactionIndex, err, memo, blockTime, confirmationStatus`.
- full item (`jsonParsed`): `slot, transactionIndex, blockTime, version, meta, transaction` — the
  `getTransaction` shape plus `transactionIndex`. Token amounts are strings (`uiTokenAmount.amount`).
- **Token format**: `"<slot>:<position>"`, e.g. `"477038862:151"`. Pass it back unchanged as
  `paginationToken`.
- **A page shorter than `limit` still carries a token.** The end is signalled only by a further
  call that returns `{"data":[],"paginationToken":null}` (every wallet's `signatures-last.json`).
  So a loop must stop on `paginationToken === null`, never on `data.length < limit`, and every full
  traversal costs one extra (empty) call.
- `limit` maximum is 1000 in both modes; `limit: 5000` is rejected (see §6).

## 3. Pre-flight count

Signatures mode, `limit: 1000`, paged by `paginationToken`, before any CoinGecko call.
Calls = `ceil(n / 1000) + 1` (the terminal empty page). Measured sequentially from a laptop:

| Wallet | Transactions | Calls | Wall time | Credits |
|---|---|---|---|---|
| large-wallet | 8,622 | 10 | 2.1 s | 100 |
| jupiter-multihop | 494 | 2 | 0.37 s | 20 |
| pumpfun-trader | 208 | 2 | 0.37 s | 20 |
| pre-dec-2022 | 111 | 2 | 0.38 s | 20 |
| token2022-holder | 76 | 2 | 0.42 s | 20 |

Signatures pages took 253 ms median (max 671 ms) over 554 calls; full pages of 50 `jsonParsed`
transactions took 305 ms median (max 490 ms) over 25 calls.

## 4. History depth: `balanceChanged` before December 2022

Helius states that `tokenAccounts` depends on token-balance owner metadata introduced at slot
**111,491,819**. Recorded on wallet `3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY` (Raydium AMM v4
user, Dec 2021), same request with only `filters.tokenAccounts` changed:

| Window | `balanceChanged` | `none` | Fixtures |
|---|---|---|---|
| `slot < 111491819` | 14 signatures | 14 signatures, **identical list** | `pre-dec-2022/pre2022-signatures-{balanceChanged,none}.json` |
| `slot >= 111491819` (oldest first) | 97 | 94 (all 94 included) | `pre-dec-2022/post2022-signatures-{balanceChanged,none}.json` |

Before the slot, `balanceChanged` adds nothing: it returns only transactions that reference the
wallet address itself. A transaction that moved a token account owned by the wallet without naming
the wallet is invisible there. After the slot it finds 3 such transactions here. This defines
`history_coverage = pre_2022_gap`: set it when the wallet has any transaction before slot
111,491,819 (the scan cannot prove token-account completeness before it). A full page of the
pre-slot window is in `pre-dec-2022/pre2022-full-p1.json` (14 legacy transactions).

## 5. Credit cost per call type

No response header carries credits or rate-limit state (recorded header names: `alt-svc`,
`cf-cache-status`, `cf-ray`, `content-type`, `date`, `server`, `set-cookie`, `zid`, …; 429 adds
`retry-after`). Costs below are Helius's published metering (helius.dev/docs/billing/credits, read
2026-12-05), applied to each recorded call:

| Call | Credits |
|---|---|
| gTFA signatures | 10 flat per call, regardless of count |
| gTFA full | 10 per 100 returned transactions, rounded up, minimum 10 |
| standard RPC (`getAccountInfo`, `getTokenAccountsByOwner`, `getHealth`) | 1 |
| failed response (JSON-RPC error, 429) | 0 (per Helius: "Failed API responses: Free") |

Per scan, a wallet of `n` transactions read in full costs about
`10 × (ceil(n/1000) + 1)` (pre-flight) `+ 10 × ceil(n/100) + 10` (full read, plus its terminal call):
500 tx ≈ 80 credits; 5,000 tx ≈ 570 credits; 20,000 tx ≈ 2,220 credits.

Spend for this spike: **5,785 credits estimated** (585 calls: 554 gTFA signatures = 5,530; 25 gTFA
full = 250; 5 standard RPC = 5; one 429 and one JSON-RPC error = 0). Most of it was the search for
suitable wallets (counting candidate signers).

## 6. Error and 429 envelopes

- **Invalid parameter → HTTP 200 with a JSON-RPC error** (not a 4xx):
  `{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Bad request: Invalid limit: You can only request up to 1000 transactions at a time. Please reduce your limit and try again."}}`
  (`errors-and-limits/error-invalid-limit.json`). A client must check `error` on every 200.
- **Rate limit → HTTP 429, plain-text body `Too Many Requests`, header `retry-after: 1`**
  (`errors-and-limits/error-429-burst.json`). The body is not JSON, unlike the `-32005` JSON example in
  Helius's docs, so a client must not `JSON.parse` a 429.
- Burst: 30 concurrent `limit: 1` signatures calls against the 111-transaction wallet → 29 × 200 and
  1 × 429. The limiter tolerates short bursts above 10 RPS; the shared token bucket should still
  hold the documented 10 RPS.

## 7. Wallets and the wallet-size assumption

| Label | Address | Transactions | Covers (from the full pages) |
|---|---|---|---|
| pumpfun-trader | `3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj` | 208 | pump.fun bonding curve (58 of 100 txs), PumpSwap graduated (8), Jupiter multi-hop (17), Token-2022 pump mints, many zero-balance token accounts |
| jupiter-multihop | `21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk` | 494 | Jupiter v6 routes (4 txs with ≥ 2 AMM calls), 17 failed transactions |
| pre-dec-2022 | `3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY` | 111 | 14 transactions before slot 111,491,819 (Raydium AMM v4, Dec 2021) |
| token2022-holder | `2GvBC7uptrGdbPbdN2ssN1h8owucHJnGiDQ7LnaCWcXP` | 76 | holds TSLAx `XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB` (Token-2022 with `scaledUiAmountConfig`; for M0-05) |
| large-wallet | `3TamJQZhGHJtiVPoBdSy9wHY7EHm6THJJ4oKAhgYXhUP` | 8,622 | ≥ 5k transactions, Jupiter + PumpSwap |

All are public mainnet wallets found from on-chain activity (signers of recent pump.fun, PumpSwap,
Jupiter and Raydium transactions, and of TSLAx transactions).

**Assumption (architecture §1): median 500, p95 5,000, 20,000 supported. Status: corrected, not
confirmed.** The five wallets were chosen for coverage, so they say nothing about the median. A
less biased look: 31 wallets that signed Jupiter transactions in one 100-transaction page (slot
< 465,000,000), counted with up to 15 pre-flight pages each: median **2,660**; 9 of 31 had
**≥ 14,000** (count stopped at the cap); separately, all 7 signers sampled at slot ~477.8M had
≥ 3,000 and the 2 counted further had **≥ 40,000**. Sampling by transaction over-weights bots, so this is not the distribution of pasted
wallets either, but the tail is clearly far heavier than p95 5k: wallets over 20,000 transactions
will be pasted. The pre-flight cap and `history_coverage = truncated` are a required path, not an
edge case (BL-01, owner M1-03).
