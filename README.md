# Unpriced

**Paste a Solana wallet. Every trade your tax tool can't price gets an exact, sourced price in your currency.**

Data by CoinGecko API.

## Problem
Tax tools price tokens from coin listings. Most Solana long-tail tokens (pump.fun launches, tokens that died before any listing, airdrops) never get a listing. So users see pages of "Missing market price" errors, or a silent $0. *(Evidence and screenshots: filled by M5-02.)*

## Solution
Unpriced reads your wallet's own transactions and prices each unpriced event from what actually happened on-chain. A swap's price is your own fill. Other events are priced from pool data, including dead and bonding-curve pools. Every price shows its evidence tier and a receipt. Dead tokens get a facts-only record. Results export back into Koinly, Awaken, KoinX and CoinTracker.

## Why now
*(Filled by M5-02: CoinGecko inactive-token pricing (Dec 2025), Solana wallet trades (Dec 2026), 2026 reporting rules.)*

## Architecture
See [docs/architecture.md](docs/architecture.md) and [docs/adr/](docs/adr/).
```
Browser ─► Next.js (Vercel) ─► Vercel Workflow scan ─► Helius RPC · CoinGecko API
                     └──────► Neon Postgres
```

## How CoinGecko API is used
*(Filled by M5-02: endpoint families and what each powers.)*

## How Solana is used
*(Filled by M5-02: RPC ledger, Token-2022 scaled amounts, user-signed close of empty accounts.)*

## Demo
- Live app: *(M5-02)*
- Video (≤ 3 min): *(M5-03)*
- Screenshots: *(M5-02)*

## Future vision
*(Filled by M5-02 from PROJECT.md §11.)*

## How to run
*(Filled by M5-02: 1. hosted app · 2. `make up` with your own keys (see `.env.example`) · 3. `pnpm test:e2e`, which replays recorded real responses with no keys.)*

## What's new since 1 Dec 2026
Everything in this repository was built from 1 Dec 2026 for the Long Tail hackathon.

## Licence
MIT. See [LICENSE](LICENSE).
