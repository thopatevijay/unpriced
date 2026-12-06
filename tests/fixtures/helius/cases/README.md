# Normaliser cases (M2-01)

One real mainnet transaction per case, read by `tests/unit/ledger/normalise.cases.test.ts`. Each file holds
`case`, `owner` (the wallet the case is normalised for), `signature`, `why`, the request that produced it and
`tx`, the gTFA `full` item (jsonParsed) verbatim. Cases with a `source` are copied from an M0-03 recording
(no new call). The others were recorded for M2-01 with `scripts/spikes/record-cases.ts` (gTFA pinned to the
transaction's slot, whole response kept in `response`); `spam-transfer` also keeps the DAS `getAsset`
responses for its two mints in `context.getAsset`. `manifest.json` lists the recorded calls.

| Case | Signature | Source | Why |
|---|---|---|---|
| `sol-to-token-swap` | `4fK5FuNs6NdJa3RZMNjKeGqDY915p1RXFYd3fjetEaBfGcTYpvfb6cGckJFPrQRe6EcihpU8NEg9iMLCJmEV7q9k` | pre-dec-2022/full-p1.json | Jupiter route spending 0.055 SOL for a token through two pools; the only extra legs are the network fee and a temporary wSOL account |
| `token-to-sol-swap` | `53MFt9XAuVRuikiidJJt2QKUJFbSNZNaWfhUEDNxBPKBbyHPFL5wYFXwh5dTzQaJe3W7mYMKuG3pHGE12NWRxzA7` | pre-dec-2022/full-p1.json | Jupiter route selling 3,930 of a token for SOL through Raydium AMM and a CLMM; the SOL arrives as wSOL and is unwrapped |
| `token-to-token-swap` | `5mWLaxb8ntdxTFXvyz1VfwWDBKsACt8pUVPQN4YcrBAERC3eC4VZZSYuCoB2Aiv11K32cVztQRoYJ8Ns3HNPg2Z8` | token2022-holder/full-p1.json | Raydium CLMM swap of one token for another (no SOL leg besides the fee), from the M1 production wallet |
| `jito-tip-swap` | `3a9wCfSLuC58EjeXZtUygUfKrAXFShANDbDrB3Ho22ZQhFZAZVbEGg7nqfb6ETXnybFDkX4Z67fJSFKrejbABALJ` | recorded for M2-01 | pump.fun bonding-curve buy (SOL to token) that also tips a Jito tip account from the wallet; picked from a gTFA page of tip account 96gYZG… (2026-12-06) |
| `platform-fee-swap` | `4YT8M8fSU31Y7sz5F18f6etoUU9CjGJfuehTuQ3QU7GVP8U3NcNUGSFdxeZs5dqw3aU1qAWkTgFZuhrcv33fTHr5` | large-wallet/full-p1.json | PumpSwap buy through Jupiter: a protocol fee goes from the wallet's wSOL to a non-pool account inside the swap, and a trading bot takes 0.008 + 0.002 SOL at the top level |
| `failed-tx` | `3TfLodHZECCW3tsWtdhza3sYRZxpk4jC45SDYzN9TJRWtCUG6JswQrX442oXquP7MW3BQXsYxmqAUQ4JKnAQtjfv` | jupiter-multihop/full-p1.json | A Jupiter swap that failed on chain: only the network fee left the wallet |
| `nonsigner-fill` | `3bkcHPFzcS1uQ9cVoNWBfj89qkKvjZNoRTVpZ5tnuRwMQdPBjM1NSL9mFFYMoMcUyD1AwmBnoNWY2TTb9F8ovq6P` | recorded for M2-01 | Jupiter Trigger (limit order v2) fill: a keeper signs and pays, the maker wallet receives the SOL output and the escrow rent without signing; picked from a gTFA page of program j1o2qR… (2026-12-06) |
| `token2022-transfer-fee` | `53MhecpD4FtPeMRanQGKR3EzyFHXVoJ7yNovHrhGqDc3k1g5TKz2Z9sWQ4YVg6tHPFzSkiKoWwPhHouLrJJTzxZi` | large-wallet/full-p1.json | Buy of a Token-2022 mint with a 1% transfer fee: the pool sends 510,551,262,663 raw, the wallet receives 505,445,750,036, the rest is withheld |
| `wsol-open-close` | `4MzFVQ5tZvLTUsWcUmCgVVH15PKDfSSU915LvGkL45YQPJDnfnb2DEKqyMgn5wnFv5txFHU3NkrJYvnHnWsNYuGd` | jupiter-multihop/full-p1.json | Sell to SOL where the wallet opens a wSOL ATA, receives the proceeds in it and closes it in the same transaction |
| `ata-create` | `3oKHy8jYLY3xRiitNgoXtQcAxPrZTMcPZz2ah7PEvk1rGD1VUuCpYj8LqfVMatxqYiaQvq73L5UnRpZkfACV99SP` | pre-dec-2022/pre2022-full-p1.json | The wallet creates its own wSOL ATA (pre-funded, old style) and wraps 0.01 SOL into it; only rent and the fee leave its SOL |
| `account-close` | `51NqQjVHUQK6VwEacHi6PtsVZFQ46TKHzAcTpmeeDgJCT5tucyT1Yi5opzNMPrYbFiuQR5rWvHzzTNcdKXYdwXdL` | pre-dec-2022/full-p1.json | The wallet closes its wSOL ATA: the wrapped SOL is unwrapped (net zero after folding) and the rent comes back |
| `multi-asset-swap` | `5DPeTzvTnj9V8rdU8cSf7vxuUVnKoGmzpHNgcQpnmX8uK3L9UGTeHm8QBnErD2Aq8tn9c1LGxrcaqTXbNiW41CQo` | pre-dec-2022/full-p1.json | A route with 3 net mints: a Kamino vault withdrawal burns shares and swaps through an Orca Whirlpool, paying the wallet two tokens. The recordings hold no Jupiter multi-hop that leaves more than 2 net mints |
| `airdrop` | `2LG4hJVM53BvqWw9SH1UXhivm1TZG5meDdDSy14VWEHWb865nUeQC342Rw6b3CeGigTGw9nxCTuamDuzHTE2ZMeY` | pre-dec-2022/pre2022-full-p1.json | SRM distribution: the sender signs, creates the wallet's ATA and sends 6.59 SRM; balances carry no owner field (before Dec 2022) |
| `spam-transfer` | `6L81vV8S59ViSGx8aj8Bfu2ryVr1yvqbZw2m4N7Lqz5cGbs2Vd5YnEc9DAABvb4Ug4DPWwXYV4XhbNcg2UQ9Jng` | recorded for M2-01 | Unsolicited drop of two tokens to a public wallet: the sender signs, pays and creates both ATAs; one token is named 'orcawall.com (+700 ORСА)' (a URL and Cyrillic look-alikes). Found via DAS getAssetsByOwner and a gTFA page of the receiving ATA (2026-12-06) |
| `sol-transfer-in` | `2DFps9wFQwUxERGB2MbeP3iXLgWWoXCFpWcYt88cDn57iGooHXDevoUes3ro4qsmG5Q9Ykwqv8ckaP8u76i7h4Eo` | pre-dec-2022/pre2022-full-p1.json | A plain system transfer of 0.095 SOL into the wallet, sent and paid by another account |
| `sol-transfer-out` | `65N6tVZZtJjAr6vzCEXkQj1JLBSucL8W4BeNtxgbouGGLFQvvzKHWsSoudoiwSKR59Fb7HwUmZFr3b1pjfxLdg4j` | jupiter-multihop/full-p2.json | A plain system transfer of 0.01051477 SOL out of the wallet, which pays the fee |
