# Devnet proof: closing empty token accounts (M4-03, ADR 0008)

Run 2026-12-08T09:10:11.236Z by `pnpm proof:devnet-close` on **devnet** (genesis hash `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, RPC `https://api.devnet.solana.com/`).
Test wallet [`6fSh31APsnjAHMaPS9TorWP5Fm1Mkkjn9peQoVMfd7EF`](https://explorer.solana.com/address/6fSh31APsnjAHMaPS9TorWP5Fm1Mkkjn9peQoVMfd7EF?cluster=devnet): a devnet test keypair kept outside the repo. Result: **all checks passed**.

The run uses the cleanup page's own code: `planClose` over `getTokenAccountsByOwner` (as the server sends it), then
`simulateCleanup` (fresh `getMultipleAccounts`, re-check, `cleanup-tx.ts` build, `simulateTransaction`), then
`runCleanup` (a fresh blockhash per batch, rebuild and re-validate against the instruction allowlist, one signature
per batch, confirmation by `getSignatureStatuses`). Only the signer differs: the page's wallet, here the test keypair.

## Set-up (this run)

- SPL Token: 3 empty accounts, 1 holding 5 tokens, 1 empty and frozen by the mint's freeze authority.
- Token-2022 (1% transfer fee): 2 empty accounts, one of them holding a withheld transfer fee; the source account keeps a balance.
- 11 set-up transactions: [`4Eka8XFb…VzfGBd34`](https://explorer.solana.com/tx/4Eka8XFby7vJbCUT3fBDRNaVam2hz4nuKhVgsa1VdyR77D99WfxfMSoMzrFwUaBpWz54haRiKbLAeDfpVzfGBd34?cluster=devnet), [`3v2tbAsa…qpFdt6Rm`](https://explorer.solana.com/tx/3v2tbAsabA4dj3z8nnD4Z7c7gPF9C3YwBHF9RFM4v5QYyiaDfq9ZcFxNaedHtjShPzkGr1Z3Qk612cpiqpFdt6Rm?cluster=devnet), [`3zzJsaTE…6WhjHhCH`](https://explorer.solana.com/tx/3zzJsaTEH5QHz9oTGUYHfhQoWJLcbPFTBY2rkCSAAdYDtr3TMNs6H1cKoZrxrD8tXBYNK2G3QDCbUjHw6WhjHhCH?cluster=devnet), [`4ZTKQ4B3…duVAERRe`](https://explorer.solana.com/tx/4ZTKQ4B3qy4TiMaUnCWCyY1CKX5ZJBAi3hNHNDDinJVM52Fw9kGd1EHcaDuoyYPFBSRswhiPiRf448SfduVAERRe?cluster=devnet), [`3NKPVb2g…dq2q6GLs`](https://explorer.solana.com/tx/3NKPVb2gmhZVc69bqbGyc9VDR5V9rM8FJrJB5yUEHBf3H72kByrKnygJLeEXCNGHspXwJGgpkof4SLkedq2q6GLs?cluster=devnet), [`46ZoUG8R…iw5CSsuZ`](https://explorer.solana.com/tx/46ZoUG8RFBnNfy4hp7ZQXrK5QgPwisj4PdB2JKWaodFYfrk3uBKJMXLmhvzFs6DXq8zn8BKaVVuKykRKiw5CSsuZ?cluster=devnet), [`5X948UJT…w8kc4R75`](https://explorer.solana.com/tx/5X948UJTbXBbX1NXSgPMZsiza6ms2wVMUkyrhPZG1QDZD4hbPEtgYJxUPzmFvhNe2w2mZi4yTKHWKNfEw8kc4R75?cluster=devnet), [`3mvr5o8v…wTwopkss`](https://explorer.solana.com/tx/3mvr5o8vM9qz5Bc4sCBeB2TmF1MBSMufhYTZXGB3h8bsDCKv6oQmH6QJuq7vwgqKivRnoMz9ue5mWRSqwTwopkss?cluster=devnet), [`2ybRwzCK…neC7o1Hr`](https://explorer.solana.com/tx/2ybRwzCKV5PQr8x54nFxdcS91DkMxF9nUUAGE1m4KFZcGChCZ1i8V8xFBzmR2e79qPcDyMFgcxHFVTU3neC7o1Hr?cluster=devnet), [`Q51Z6tYb…bx6afTBz`](https://explorer.solana.com/tx/Q51Z6tYbuX67B7y4F5M9f5Vpbaj7wUBS7JnSDyPcRLWjYgAXv8YpuQgF25y2wNvjodbtgW4uwna6VR7bx6afTBz?cluster=devnet), [`5rrPdHzt…FwMitRvX`](https://explorer.solana.com/tx/5rrPdHztEkRi48zmuqLYjxHivcwamXs3B8nXibPAaFQEpVZh5LG8UM3tDeKUgGTw37LkdjDVMizyLZ5tFwMitRvX?cluster=devnet).

## Close transactions (signed one at a time)

| Batch | Accounts | Lamports (simulated) | Signature |
|---|---|---|---|
| 1 | 5 | 3839325 | [`4AKqiWPn…dtTN6efS`](https://explorer.solana.com/tx/4AKqiWPnQzYWXNWcgY3kPW1bJNGEgcsY4x5kJSKe1vhPRNdskpnAC1cgvpZaX9gCNH4xZhHzzxWUERVLdtTN6efS?cluster=devnet) |

## Accounts closed (5)

| Account | Program | Withheld fee harvested first | Lamports (planned) | Lamports (simulated) |
|---|---|---|---|---|
| [`3iRAxd2MxoJ1qsKHECe67PLtA9fjgXKUfYQkbkxHAKD8`](https://explorer.solana.com/address/3iRAxd2MxoJ1qsKHECe67PLtA9fjgXKUfYQkbkxHAKD8?cluster=devnet) | token | no | 754475 | 754475 |
| [`BN3K3jXcAHGfmf3dpQM8svDWZ2WPEgKtACUburmA3864`](https://explorer.solana.com/address/BN3K3jXcAHGfmf3dpQM8svDWZ2WPEgKtACUburmA3864?cluster=devnet) | token | no | 754475 | 754475 |
| [`DRjMPrh7z3THSpZtAMeUDig6nR66hxX6musGWqAHgMeV`](https://explorer.solana.com/address/DRjMPrh7z3THSpZtAMeUDig6nR66hxX6musGWqAHgMeV?cluster=devnet) | token | no | 754475 | 754475 |
| [`CAT6mRzxRyCevoAweVgSYq6LFQNGwWgztaFJ9PrxAAE8`](https://explorer.solana.com/address/CAT6mRzxRyCevoAweVgSYq6LFQNGwWgztaFJ9PrxAAE8?cluster=devnet) | token-2022 | no | 787950 | 787950 |
| [`GXbmBNSDM56vi4qUgC15Dq4VDgoaHKooJUjPonyim8Wj`](https://explorer.solana.com/address/GXbmBNSDM56vi4qUgC15Dq4VDgoaHKooJUjPonyim8Wj?cluster=devnet) | token-2022 | yes | 787950 | 787950 |

## Accounts excluded (9), left untouched

Includes accounts left by earlier runs of this proof on the same test wallet.

| Account | Program | Token amount | Reasons (left untouched) |
|---|---|---|---|
| [`3pXXuHUQyMfEZChwThN1UPysfBYpXCyGBk16MqiFg4vp`](https://explorer.solana.com/address/3pXXuHUQyMfEZChwThN1UPysfBYpXCyGBk16MqiFg4vp?cluster=devnet) | token | 5 | non_zero_balance |
| [`4MHizcKLizbKGudwr5UnGM1T4FZQSLNeqHMeQdWPX2Ww`](https://explorer.solana.com/address/4MHizcKLizbKGudwr5UnGM1T4FZQSLNeqHMeQdWPX2Ww?cluster=devnet) | token | 5 | non_zero_balance |
| [`6jHrtAuXVVR87ZUCpuirKTxFoQnPPkuBmHmZL4jKhimS`](https://explorer.solana.com/address/6jHrtAuXVVR87ZUCpuirKTxFoQnPPkuBmHmZL4jKhimS?cluster=devnet) | token | 0 | frozen |
| [`96WVfBDTvXciWVWYWuFZr7iDpqwBYjWpqMG7ePd6WmTD`](https://explorer.solana.com/address/96WVfBDTvXciWVWYWuFZr7iDpqwBYjWpqMG7ePd6WmTD?cluster=devnet) | token | 0 | frozen |
| [`9eAmXiXNeg6SsJ4zddaYwuxkfSRTp8r3jh2kXUmVMNU9`](https://explorer.solana.com/address/9eAmXiXNeg6SsJ4zddaYwuxkfSRTp8r3jh2kXUmVMNU9?cluster=devnet) | token | 5 | non_zero_balance |
| [`DgnKSbaSQMh9L9obeoRR6H8UMWuH5hwUiCySQEuWj8EQ`](https://explorer.solana.com/address/DgnKSbaSQMh9L9obeoRR6H8UMWuH5hwUiCySQEuWj8EQ?cluster=devnet) | token | 0 | frozen |
| [`4ZrqGqrkFfgGVqgrurjgC5fhs4ekgxYQxQurer2AzLBi`](https://explorer.solana.com/address/4ZrqGqrkFfgGVqgrurjgC5fhs4ekgxYQxQurer2AzLBi?cluster=devnet) | token-2022 | 980 | non_zero_balance |
| [`7ZiH84eQ4Xz97aAKrzQ1L9vba2SPimfqbJdK5saYpTqN`](https://explorer.solana.com/address/7ZiH84eQ4Xz97aAKrzQ1L9vba2SPimfqbJdK5saYpTqN?cluster=devnet) | token-2022 | 980 | non_zero_balance |
| [`BB3HQAdMZMtd3W1MikrTYvT3ptvYoXqeU29UNAdJuhPq`](https://explorer.solana.com/address/BB3HQAdMZMtd3W1MikrTYvT3ptvYoXqeU29UNAdJuhPq?cluster=devnet) | token-2022 | 980 | non_zero_balance |

## Lamports

| Simulated total | Reclaimed (owner balance change + network fee, per confirmed transaction) | Network fees paid | Equal |
|---|---|---|---|
| 3839325 | 3839325 | 5007 | yes |

## Earlier runs

Kept verbatim; each run uses fresh devnet accounts made by its own set-up.

### M4-03 run (PR #127)


Run 2026-12-08T07:45:21.487Z by `pnpm proof:devnet-close` on **devnet** (genesis hash `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, RPC `https://api.devnet.solana.com/`).
Test wallet [`6fSh31APsnjAHMaPS9TorWP5Fm1Mkkjn9peQoVMfd7EF`](https://explorer.solana.com/address/6fSh31APsnjAHMaPS9TorWP5Fm1Mkkjn9peQoVMfd7EF?cluster=devnet): a devnet test keypair kept outside the repo. Result: **all checks passed**.

The run uses the cleanup page's own code: `planClose` over `getTokenAccountsByOwner` (as the server sends it), then
`simulateCleanup` (fresh `getMultipleAccounts`, re-check, `cleanup-tx.ts` build, `simulateTransaction`), then
`runCleanup` (a fresh blockhash per batch, rebuild and re-validate against the instruction allowlist, one signature
per batch, confirmation by `getSignatureStatuses`). Only the signer differs: the page's wallet, here the test keypair.

#### Set-up (this run)

- SPL Token: 3 empty accounts, 1 holding 5 tokens, 1 empty and frozen by the mint's freeze authority.
- Token-2022 (1% transfer fee): 2 empty accounts, one of them holding a withheld transfer fee; the source account keeps a balance.
- 11 set-up transactions: [`38yrwJhE…M8C7tzmP`](https://explorer.solana.com/tx/38yrwJhEgdfHz8B5qje474cJYModwvUBgqUmEWHGGGq86ftGVsarAhdGi5dXUbENQbX7WDz6BRNyao6hM8C7tzmP?cluster=devnet), [`55nY6nAF…HetknZxt`](https://explorer.solana.com/tx/55nY6nAFsnVtEqD8KFYTiDKGb9BeSL87sydKxoTSoGjPfrYRGmykeWcb6QDGUtTLiWhaqsxRpHFAC5mmHetknZxt?cluster=devnet), [`2XnVjRgV…xDEpp7Kv`](https://explorer.solana.com/tx/2XnVjRgV6hc1qTLQhFuLapKAL2p6dNvcinwSCrYDfuyZeZRxeRW6cNsorJt1gZN8WUiwmFYtdPXwyHg4xDEpp7Kv?cluster=devnet), [`XbaLQaD5…JaDhsAUV`](https://explorer.solana.com/tx/XbaLQaD5VRLPSEbwoXLehy4qcc8oxz16TnCNMjyyHQZfdygkpPfjSViVkKotEB7Eevybr3Adb6R579wJaDhsAUV?cluster=devnet), [`4MML6TpA…gzPUW2KT`](https://explorer.solana.com/tx/4MML6TpAjCFtSbFcdeZY75nA3xqQsHTqZ95otFJbpr7hM1mTEd77zqMZr3bCxTrjnwAUR3SQrTAHANEXgzPUW2KT?cluster=devnet), [`2gMt8tdR…vq6Nr1in`](https://explorer.solana.com/tx/2gMt8tdRQ4HPubrxuT36buEXfuZsaM1RQEMJeaf15hGJNxmYQNhzGpsY38digkSAmfVJND4Do8SM7Vctvq6Nr1in?cluster=devnet), [`2LE7efLz…6EhvGqgB`](https://explorer.solana.com/tx/2LE7efLzZfH7qDkVX9CHHnMjrNuoC1yeoej2H4x5f5hxgX2trC9pvQuX1dDJ7cTp6euuEsKHPJtmhY9S6EhvGqgB?cluster=devnet), [`2Q533rUm…XJpur83M`](https://explorer.solana.com/tx/2Q533rUmVRWX6zBUPBQLtKLZ6h2iC1FB48sPDZ9je2iC7KhS1kEZwT7aCDCucpLiTBma4HDyif7hjTFEXJpur83M?cluster=devnet), [`5izMo3tu…suR6Ldxy`](https://explorer.solana.com/tx/5izMo3tuRcWRoJJ48UFSa6i5S6fHmjCH9YAgKG94D4Qt4TtLx5vkhr5wLgXjWxyhyQcZBbJfjQnrkCUtsuR6Ldxy?cluster=devnet), [`2vsDL8EW…z3CNUu6u`](https://explorer.solana.com/tx/2vsDL8EWzNxxaNhrcLXTeCSoUzJifmF1mMLoTaZhKjNpCsgU21r6nP91ksvTn6ZxwX9kmCVQkqzuyNNCz3CNUu6u?cluster=devnet), [`9sS61jmr…TEWpNA1f`](https://explorer.solana.com/tx/9sS61jmrgACd36ydWkcsDzvBmDC1aX4VoDBnVauhfJty35nb9aWYrk9urqrEYRWCv8J1eFSd1WRPk8vTEWpNA1f?cluster=devnet).

#### Close transactions (signed one at a time)

| Batch | Accounts | Lamports (simulated) | Signature |
|---|---|---|---|
| 1 | 5 | 3839325 | [`Z5uHuFDC…m7p8F6DQ`](https://explorer.solana.com/tx/Z5uHuFDCfUypMQoAuVq2XY9PZ67WNcK1MR7k9S3uMtkDQzyHFt4qijTds429QSGEHMFBsrXZHEouLF7m7p8F6DQ?cluster=devnet) |

#### Accounts closed (5)

| Account | Program | Withheld fee harvested first | Lamports (planned) | Lamports (simulated) |
|---|---|---|---|---|
| [`31eVQdJJv3ha4sDArgR1BnV1DxSnh9NyFXUmNMtnEEb7`](https://explorer.solana.com/address/31eVQdJJv3ha4sDArgR1BnV1DxSnh9NyFXUmNMtnEEb7?cluster=devnet) | token | no | 754475 | 754475 |
| [`7EkEvS8HbCxVSffqPnqt6mx1ivYDrs3b5APiVfmjdi19`](https://explorer.solana.com/address/7EkEvS8HbCxVSffqPnqt6mx1ivYDrs3b5APiVfmjdi19?cluster=devnet) | token | no | 754475 | 754475 |
| [`CuHhWELTQiec1e4PAZiV8xoGZhuq6kwNCq5mxj5L2v9j`](https://explorer.solana.com/address/CuHhWELTQiec1e4PAZiV8xoGZhuq6kwNCq5mxj5L2v9j?cluster=devnet) | token | no | 754475 | 754475 |
| [`7BRcsi9GFR84SqNgYxYMfwztoCQgHoeQXmxHXCMsShHy`](https://explorer.solana.com/address/7BRcsi9GFR84SqNgYxYMfwztoCQgHoeQXmxHXCMsShHy?cluster=devnet) | token-2022 | yes | 787950 | 787950 |
| [`Aa9DKttRtc3MfNGYsKNfWEU2aU992WvusEyEXiZeeEVJ`](https://explorer.solana.com/address/Aa9DKttRtc3MfNGYsKNfWEU2aU992WvusEyEXiZeeEVJ?cluster=devnet) | token-2022 | no | 787950 | 787950 |

#### Accounts excluded (6), left untouched

Includes accounts left by earlier runs of this proof on the same test wallet.

| Account | Program | Token amount | Reasons (left untouched) |
|---|---|---|---|
| [`3pXXuHUQyMfEZChwThN1UPysfBYpXCyGBk16MqiFg4vp`](https://explorer.solana.com/address/3pXXuHUQyMfEZChwThN1UPysfBYpXCyGBk16MqiFg4vp?cluster=devnet) | token | 5 | non_zero_balance |
| [`4MHizcKLizbKGudwr5UnGM1T4FZQSLNeqHMeQdWPX2Ww`](https://explorer.solana.com/address/4MHizcKLizbKGudwr5UnGM1T4FZQSLNeqHMeQdWPX2Ww?cluster=devnet) | token | 5 | non_zero_balance |
| [`6jHrtAuXVVR87ZUCpuirKTxFoQnPPkuBmHmZL4jKhimS`](https://explorer.solana.com/address/6jHrtAuXVVR87ZUCpuirKTxFoQnPPkuBmHmZL4jKhimS?cluster=devnet) | token | 0 | frozen |
| [`96WVfBDTvXciWVWYWuFZr7iDpqwBYjWpqMG7ePd6WmTD`](https://explorer.solana.com/address/96WVfBDTvXciWVWYWuFZr7iDpqwBYjWpqMG7ePd6WmTD?cluster=devnet) | token | 0 | frozen |
| [`4ZrqGqrkFfgGVqgrurjgC5fhs4ekgxYQxQurer2AzLBi`](https://explorer.solana.com/address/4ZrqGqrkFfgGVqgrurjgC5fhs4ekgxYQxQurer2AzLBi?cluster=devnet) | token-2022 | 980 | non_zero_balance |
| [`7ZiH84eQ4Xz97aAKrzQ1L9vba2SPimfqbJdK5saYpTqN`](https://explorer.solana.com/address/7ZiH84eQ4Xz97aAKrzQ1L9vba2SPimfqbJdK5saYpTqN?cluster=devnet) | token-2022 | 980 | non_zero_balance |

#### Lamports

| Simulated total | Reclaimed (owner balance change + network fee, per confirmed transaction) | Network fees paid | Equal |
|---|---|---|---|
| 3839325 | 3839325 | 5007 | yes |
