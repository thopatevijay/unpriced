# Devnet proof: closing empty token accounts (M4-03, ADR 0008)

Run 2026-12-08T07:45:21.487Z by `pnpm proof:devnet-close` on **devnet** (genesis hash `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, RPC `https://api.devnet.solana.com/`).
Test wallet [`6fSh31APsnjAHMaPS9TorWP5Fm1Mkkjn9peQoVMfd7EF`](https://explorer.solana.com/address/6fSh31APsnjAHMaPS9TorWP5Fm1Mkkjn9peQoVMfd7EF?cluster=devnet): a devnet test keypair kept outside the repo. Result: **all checks passed**.

The run uses the cleanup page's own code: `planClose` over `getTokenAccountsByOwner` (as the server sends it), then
`simulateCleanup` (fresh `getMultipleAccounts`, re-check, `cleanup-tx.ts` build, `simulateTransaction`), then
`runCleanup` (a fresh blockhash per batch, rebuild and re-validate against the instruction allowlist, one signature
per batch, confirmation by `getSignatureStatuses`). Only the signer differs: the page's wallet, here the test keypair.

## Set-up (this run)

- SPL Token: 3 empty accounts, 1 holding 5 tokens, 1 empty and frozen by the mint's freeze authority.
- Token-2022 (1% transfer fee): 2 empty accounts, one of them holding a withheld transfer fee; the source account keeps a balance.
- 11 set-up transactions: [`38yrwJhE…M8C7tzmP`](https://explorer.solana.com/tx/38yrwJhEgdfHz8B5qje474cJYModwvUBgqUmEWHGGGq86ftGVsarAhdGi5dXUbENQbX7WDz6BRNyao6hM8C7tzmP?cluster=devnet), [`55nY6nAF…HetknZxt`](https://explorer.solana.com/tx/55nY6nAFsnVtEqD8KFYTiDKGb9BeSL87sydKxoTSoGjPfrYRGmykeWcb6QDGUtTLiWhaqsxRpHFAC5mmHetknZxt?cluster=devnet), [`2XnVjRgV…xDEpp7Kv`](https://explorer.solana.com/tx/2XnVjRgV6hc1qTLQhFuLapKAL2p6dNvcinwSCrYDfuyZeZRxeRW6cNsorJt1gZN8WUiwmFYtdPXwyHg4xDEpp7Kv?cluster=devnet), [`XbaLQaD5…JaDhsAUV`](https://explorer.solana.com/tx/XbaLQaD5VRLPSEbwoXLehy4qcc8oxz16TnCNMjyyHQZfdygkpPfjSViVkKotEB7Eevybr3Adb6R579wJaDhsAUV?cluster=devnet), [`4MML6TpA…gzPUW2KT`](https://explorer.solana.com/tx/4MML6TpAjCFtSbFcdeZY75nA3xqQsHTqZ95otFJbpr7hM1mTEd77zqMZr3bCxTrjnwAUR3SQrTAHANEXgzPUW2KT?cluster=devnet), [`2gMt8tdR…vq6Nr1in`](https://explorer.solana.com/tx/2gMt8tdRQ4HPubrxuT36buEXfuZsaM1RQEMJeaf15hGJNxmYQNhzGpsY38digkSAmfVJND4Do8SM7Vctvq6Nr1in?cluster=devnet), [`2LE7efLz…6EhvGqgB`](https://explorer.solana.com/tx/2LE7efLzZfH7qDkVX9CHHnMjrNuoC1yeoej2H4x5f5hxgX2trC9pvQuX1dDJ7cTp6euuEsKHPJtmhY9S6EhvGqgB?cluster=devnet), [`2Q533rUm…XJpur83M`](https://explorer.solana.com/tx/2Q533rUmVRWX6zBUPBQLtKLZ6h2iC1FB48sPDZ9je2iC7KhS1kEZwT7aCDCucpLiTBma4HDyif7hjTFEXJpur83M?cluster=devnet), [`5izMo3tu…suR6Ldxy`](https://explorer.solana.com/tx/5izMo3tuRcWRoJJ48UFSa6i5S6fHmjCH9YAgKG94D4Qt4TtLx5vkhr5wLgXjWxyhyQcZBbJfjQnrkCUtsuR6Ldxy?cluster=devnet), [`2vsDL8EW…z3CNUu6u`](https://explorer.solana.com/tx/2vsDL8EWzNxxaNhrcLXTeCSoUzJifmF1mMLoTaZhKjNpCsgU21r6nP91ksvTn6ZxwX9kmCVQkqzuyNNCz3CNUu6u?cluster=devnet), [`9sS61jmr…TEWpNA1f`](https://explorer.solana.com/tx/9sS61jmrgACd36ydWkcsDzvBmDC1aX4VoDBnVauhfJty35nb9aWYrk9urqrEYRWCv8J1eFSd1WRPk8vTEWpNA1f?cluster=devnet).

## Close transactions (signed one at a time)

| Batch | Accounts | Lamports (simulated) | Signature |
|---|---|---|---|
| 1 | 5 | 3839325 | [`Z5uHuFDC…m7p8F6DQ`](https://explorer.solana.com/tx/Z5uHuFDCfUypMQoAuVq2XY9PZ67WNcK1MR7k9S3uMtkDQzyHFt4qijTds429QSGEHMFBsrXZHEouLF7m7p8F6DQ?cluster=devnet) |

## Accounts closed (5)

| Account | Program | Withheld fee harvested first | Lamports (planned) | Lamports (simulated) |
|---|---|---|---|---|
| [`31eVQdJJv3ha4sDArgR1BnV1DxSnh9NyFXUmNMtnEEb7`](https://explorer.solana.com/address/31eVQdJJv3ha4sDArgR1BnV1DxSnh9NyFXUmNMtnEEb7?cluster=devnet) | token | no | 754475 | 754475 |
| [`7EkEvS8HbCxVSffqPnqt6mx1ivYDrs3b5APiVfmjdi19`](https://explorer.solana.com/address/7EkEvS8HbCxVSffqPnqt6mx1ivYDrs3b5APiVfmjdi19?cluster=devnet) | token | no | 754475 | 754475 |
| [`CuHhWELTQiec1e4PAZiV8xoGZhuq6kwNCq5mxj5L2v9j`](https://explorer.solana.com/address/CuHhWELTQiec1e4PAZiV8xoGZhuq6kwNCq5mxj5L2v9j?cluster=devnet) | token | no | 754475 | 754475 |
| [`7BRcsi9GFR84SqNgYxYMfwztoCQgHoeQXmxHXCMsShHy`](https://explorer.solana.com/address/7BRcsi9GFR84SqNgYxYMfwztoCQgHoeQXmxHXCMsShHy?cluster=devnet) | token-2022 | yes | 787950 | 787950 |
| [`Aa9DKttRtc3MfNGYsKNfWEU2aU992WvusEyEXiZeeEVJ`](https://explorer.solana.com/address/Aa9DKttRtc3MfNGYsKNfWEU2aU992WvusEyEXiZeeEVJ?cluster=devnet) | token-2022 | no | 787950 | 787950 |

## Accounts excluded (6), left untouched

Includes accounts left by earlier runs of this proof on the same test wallet.

| Account | Program | Token amount | Reasons (left untouched) |
|---|---|---|---|
| [`3pXXuHUQyMfEZChwThN1UPysfBYpXCyGBk16MqiFg4vp`](https://explorer.solana.com/address/3pXXuHUQyMfEZChwThN1UPysfBYpXCyGBk16MqiFg4vp?cluster=devnet) | token | 5 | non_zero_balance |
| [`4MHizcKLizbKGudwr5UnGM1T4FZQSLNeqHMeQdWPX2Ww`](https://explorer.solana.com/address/4MHizcKLizbKGudwr5UnGM1T4FZQSLNeqHMeQdWPX2Ww?cluster=devnet) | token | 5 | non_zero_balance |
| [`6jHrtAuXVVR87ZUCpuirKTxFoQnPPkuBmHmZL4jKhimS`](https://explorer.solana.com/address/6jHrtAuXVVR87ZUCpuirKTxFoQnPPkuBmHmZL4jKhimS?cluster=devnet) | token | 0 | frozen |
| [`96WVfBDTvXciWVWYWuFZr7iDpqwBYjWpqMG7ePd6WmTD`](https://explorer.solana.com/address/96WVfBDTvXciWVWYWuFZr7iDpqwBYjWpqMG7ePd6WmTD?cluster=devnet) | token | 0 | frozen |
| [`4ZrqGqrkFfgGVqgrurjgC5fhs4ekgxYQxQurer2AzLBi`](https://explorer.solana.com/address/4ZrqGqrkFfgGVqgrurjgC5fhs4ekgxYQxQurer2AzLBi?cluster=devnet) | token-2022 | 980 | non_zero_balance |
| [`7ZiH84eQ4Xz97aAKrzQ1L9vba2SPimfqbJdK5saYpTqN`](https://explorer.solana.com/address/7ZiH84eQ4Xz97aAKrzQ1L9vba2SPimfqbJdK5saYpTqN?cluster=devnet) | token-2022 | 980 | non_zero_balance |

## Lamports

| Simulated total | Reclaimed (owner balance change + network fee, per confirmed transaction) | Network fees paid | Equal |
|---|---|---|---|
| 3839325 | 3839325 | 5007 | yes |
