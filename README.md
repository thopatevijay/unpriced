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

## Develop
Requires Node 24 (`.nvmrc`), pnpm 10 (`corepack enable` picks the pinned version), Docker and, for the secret scan, gitleaks.

```bash
pnpm install --frozen-lockfile
make up       # Postgres 17 in Docker (waits until healthy) + Next.js dev server on http://localhost:3000
make down     # stops both (the Postgres volume is kept)
make check    # = pnpm check: lint (incl. the src/core import boundary), typecheck, unit tests
gitleaks detect --no-banner --redact
```

`PORT_OFFSET=300 make up` shifts the ports (app 3300, Postgres 5732) so several checkouts can run side by side. The local database URL is in `.env.example` (comments). `src/core` is the pure domain: ESLint fails any import of a framework, SDK, I/O module or another `src/` layer from it ([ADR 0001](docs/adr/0001-modular-monolith.md)).

## What's new since 1 Dec 2026
Everything in this repository was built from 1 Dec 2026 for the Long Tail hackathon.

## Licence
MIT. See [LICENSE](LICENSE).
