# Evidence: Token-2022 ScaledUiAmount, historical `uiAmountString` vs the multiplier, and CoinGecko's unit basis

Recorded 2026-12-05 (UTC) by M0-05 with `scripts/spikes/record-scaled.ts` (Helius, plan in
`scripts/spikes/scaled-plan.json`) and `scripts/spikes/record-scaled-cg.ts` (CoinGecko). Every
number below is in a file under `tests/fixtures/helius/token2022-scaled/` or
`tests/fixtures/coingecko/token2022-scaled/`; `tests/fixtures/helius/token2022-scaled/scaled.test.ts`
replays them offline. No key is in any request, fixture or this document.

## Decision: (b)

**Stored transaction meta does not carry the multiplier.** `pre/postTokenBalances[].uiTokenAmount.uiAmountString`
is `raw / 10^decimals`, before *and* after a multiplier change (it carries neither the multiplier in
force at execution nor today's). The amount a holder sees (`raw × multiplier / 10^decimals`) must be
rebuilt by replaying the mint's `UpdateMultiplier` history and taking, at each `blockTime`,
`blockTime >= newMultiplierEffectiveTimestamp ? newMultiplier : multiplier` from the state after the
last update before that time.

A live `getTokenAccountBalance` (and the live mint read) applies **today's** multiplier, so mixing a
live balance with historical meta amounts is wrong by the multiplier (8× for SNDKx).

## 1. Mints

| Symbol | Mint | Decimals | `ScaledUiAmountConfig` at recording (slot ≈ 477,790,469) | Fixture |
|---|---|---|---|---|
| SNDKx | `Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj` | 8 | multiplier `1`, newMultiplier `8`, newMultiplierEffectiveTimestamp `1795167000` (2026-11-20T09:30:00Z) | `mint-sndkx-jsonparsed.json`, `mint-sndkx-base64.json` |
| GOOGLx | `XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN` | 8 | multiplier `1.0023772500603487`, newMultiplier `1.0029181453141018`, timestamp `1796434200` (2026-12-05T01:30:00Z) | `mint-googlx-*.json` |
| TSLAx | `XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB` | 8 | multiplier `1`, newMultiplier `1`, timestamp `0`: **never changed** | `mint-tslax-*.json` |

TSLAx (the M0-03 handoff mint) cannot answer the question, so the primary mint is **SNDKx**, whose
multiplier went 1 → 8 (an integer step, so "scaled" and "unscaled" cannot be confused), with GOOGLx
(a fractional step) as the second case. All xStocks mints read share the authority
`S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS`. The base64 mint decodes with
`getMintDecoder()` from `@solana-program/token-2022` 0.20.2 to the same config as Helius's `jsonParsed`.

## 2. Multiplier timeline (UpdateMultiplier transactions)

Found by paging gTFA full on the authority (`record-scaled.ts updates`). The program logs
`ScaledUiAmountMintInstruction::UpdateScale`; Helius `jsonParsed` types it `updateMultiplier`. Each
issuer transaction holds **two** instructions: the first re-asserts the multiplier already in force
with its original timestamp (`0` = since initialisation; a past timestamp applies immediately), the
second schedules the next one.

| Mint | Signature | Slot | blockTime | Instruction 1 | Instruction 2 |
|---|---|---|---|---|---|
| SNDKx | `2Xv66vu8gbE3LnwouQqMhQkNRshQjzqxTzrZCTn6ym6rJcVAP2KZfZHaKvtdRvLdQeCrae4AdxJNEPvmf3UjGWxn` | 471,678,907 | 1795165154 (2026-11-20T08:59:14Z) | `1` @ `0` | `8` @ `1795167000` |
| GOOGLx | `4V5J77ryn3JaK268E3idsKDQwbshwZBafW7zdoz7Lkn49KATXPSScKFRD2JQwc13K4QRXEdpejT8kJkhrarthNQE` | 477,523,520 | 1796419435 (2026-12-04T21:23:55Z) | `1.0023772500603487` @ `1788481800` | `1.0029181453141018` @ `1796434200` |

Replaying both instructions with Token-2022's rule (`multiplier = newMultiplier` when the old
timestamp has passed; then store the new pair; a timestamp at or before now applies at once) gives
exactly the live config in §1 (test: "replaying the recorded UpdateMultiplier instructions…").

Multiplier in force: SNDKx `1` until 2026-11-20T09:30:00Z, `8` from then; GOOGLx
`1.0023772500603487` until 2026-12-05T01:30:00Z, `1.0029181453141018` from then.

## 3. Swaps straddling each change: meta vs rule

Each row is a swap through the mint's USDC pool (SNDKx pool `8i7eHkYWCT6drxktZVSbJYHgbFjeYyz1q9mJRkvSokMQ`,
GOOGLx pool `GxgCVoHKS4yWz2DqYML2vgXDLVHCwGSy76MMjbKejnZk`); amounts are the pool's token vault.

| Case | Signature | Slot | blockTime | Multiplier in force | Vault raw (pre → post) | Meta `uiAmountString` (pre → post) | raw × multiplier / 10^8 (post) |
|---|---|---|---|---|---|---|---|
| SNDKx before the update tx | `a4BPxHcLRHv2EERQnj4SML6zVcwtyoByeuDtBVX32J6xRj5WFnxxy5Y74kapsCrn4nkvzuVL3sMysomQfPfabE7` | 471,658,872 | 1795160844 (07:47:24Z) | 1 | 1843408746 → 1843376537 | 18.43408746 → 18.43376537 | 18.43376537 |
| SNDKx pending (8 scheduled) | `5ZBzPSjndPFA7hfX5tuDQPP6JRqVkwR1MT9YC9FhujyFMC5CP4TzEAp2orD6bBJbbEgqmcdGHU4kqorvKJbjARAV` | 471,686,982 | 1795166899 (09:28:19Z) | 1 | 1843040532 → 1843105151 | 18.43040532 → 18.43105151 | 18.43105151 |
| SNDKx after (10 s past effective) | `45u1ksYb2Jb7urQp7LQvnfMMAzBa3DyyFA7kHNsexnBK3xSXAyTH7ijxn9FB89exU4YXLGT9RoawgBzgadzKeaZN` | 471,687,505 | 1795167010 (09:30:10Z) | **8** | 1843105151 → 1843166573 | **18.43105151 → 18.43166573** | **147.45332584** |
| GOOGLx before | `UoU8hiW4E1bTPu4oSFMgt4zzjBmAhFU34Bwv2kGTsEVeuw2UCfRHkJc4dQcDUCAhetZjdrXyr3WkVPXsTLLDbSk` | 477,591,180 | 1796433945 (2026-12-05T01:25:45Z) | 1.0023772500603487 | 27251869747 → 27307625202 | 272.51869747 → 273.07625202 | 273.72542255 |
| GOOGLx after | `1hueMBnLwM9kC4qct492M36sRMMWfgPU8BewjTBfAkLgt5v9XY1n4LrdtR7ogqPznoHMWyF2zkzvFKHdk1B2E8T` | 477,788,883 | 1796476230 (2026-12-05T13:10:30Z) | 1.0029181453141018 | 30136649871 → 30143829064 | 301.36649871 → 301.43829064 | 302.31793137 |

Every SNDKx/GOOGLx balance in these five transactions (30 pre/post entries) has
`uiAmountString === raw / 10^decimals` (test: "every recorded uiAmountString is raw / 10^decimals…").
Under (a) the SNDKx "after" vault would read `147.45332584`; it reads `18.43166573`. Under "today's
multiplier" the "before" vault would read `147.47012296`; it reads `18.43376537`. Hence (b).

Live reads at recording (2026-12-05T13:16:14Z), for contrast:

| Account | Raw | Live `uiAmountString` | = raw × multiplier / 10^8 |
|---|---|---|---|
| SNDKx vault `BDH3aNUCD8WS11bVB8RPRFZ3UwV4B2eEuG2pJVyMswj4` | 1935711092 | 154.85688736 | × 8 |
| GOOGLx vault `GqK2WruMaPQfrTXtBMvFiwFWFFRamiQSF5buB1Li2b87` | 30187579040 | 302.75670782 | × 1.0029181453141018 |

Both equal `amountToUiAmountForScaledUiAmountMintWithoutSimulation(raw, 8, multiplier)` from
`@solana-program/token-2022` (test: "a live getTokenAccountBalance applies the current multiplier").

## 4. CoinGecko unit basis: unscaled

CoinGecko pool trades (`/onchain/networks/solana/pools/{pool}/trades/range`, fixtures in
`tests/fixtures/coingecko/token2022-scaled/`) for the same five signatures:

| Case | CoinGecko token amount | Vault \|Δraw\| / 10^8 | raw × multiplier / 10^8 | CoinGecko USD per token |
|---|---|---|---|---|
| SNDKx before | 0.00032209 | 0.00032209 | 0.00032209 | 699.43 |
| SNDKx pending | 0.00064619 | 0.00064619 | 0.00064619 | 715.29 |
| SNDKx after | **0.00061422** | **0.00061422** | 0.00491376 | **707.80** |
| GOOGLx before | 0.55755455 | 0.55755455 | 0.55887999 | 284.54 |
| GOOGLx after | 0.07179193 | 0.07179193 | 0.07200142 | 253.48 |

CoinGecko's token amount is the **unscaled** `raw / 10^decimals` in every case, and its price is per
unscaled unit: SNDKx's price is continuous across the 8× change (715.29 → 707.80, ratio 0.99; a
scaled quote would have moved by 8×). So for pricing, `value = (raw / 10^decimals) × CoinGecko price`,
with no multiplier. The multiplier matters only when showing the holder's share count, and a scaled
amount must never be multiplied by a CoinGecko price.

## 5. Spend

- Helius: 1,285 credits (calls × credits from Helius metering, logged at call time):
  `getTransactionsForAddress` full 118 × 10 = 1,180 (finding the update transactions on a busy
  authority: about 1,000 transactions a day), signatures 3 × 10 = 30, `getAccountInfo` 58 × 1,
  `getTransaction` 15 × 1, `getTokenAccountBalance` 2 × 1.
- CoinGecko: 18 calls (5 data calls: 2 token pools, 3 pool trades/range; 13 `GET /key` reads).
  `/key` api-key total read 450 before the third call and 464 after the last one; per-call deltas
  lag by seconds, so the manifest records `credits: null`.

## 6. Reproduce

```bash
node --env-file=.env scripts/spikes/record-scaled.ts updates S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS <blockTimeLte> <pages>
node --env-file=.env scripts/spikes/record-scaled.ts pick <mint> <blockTimeLte> [limit]
node --env-file=.env scripts/spikes/record-scaled.ts record scripts/spikes/scaled-plan.json
node --env-file=.env scripts/spikes/record-scaled-cg.ts trades <SYMBOL> <pool> <from> <to>
env -u HELIUS_API_KEY -u COINGECKO_API_KEY pnpm vitest run tests/fixtures/helius/token2022-scaled
```
