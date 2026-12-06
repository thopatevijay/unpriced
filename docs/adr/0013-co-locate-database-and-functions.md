# ADR 0013: Put the database and the functions in the same region

Status: accepted (2026-12-06). Done by Claude at the owner's request; see Result.

## Context
Vercel functions run in `iad1` (Washington, us-east-1), the default because `vercel.json` sets no `regions`. The Neon project `misty-block-75088244` is in `aws-ap-southeast-1` (Singapore). M0-08 measured `select 1` over Neon HTTP from production `/api/health` at a warm median of 219 ms (n=10) and 762 ms cold (BL-01 7440746732).

Every query a function makes crosses the Pacific:
- **Read step (M1-03).** Each history page costs about 3 round trips: the token-bucket take, the one-statement page commit, and the state reload. That is about 0.66 s of database latency against about 1.2 s of Helius time per 1,000-transaction page. It's acceptable for the read, but it is pure waste.
- **Price step (M2-06).** Every CoinGecko call takes a bucket token, which is one round trip of about 220 ms. A median scan makes about 170 calls, so that's about 37 s of database latency per scan.
- **Report and status polling (M1-05, ADR 0010).** Each poll and report query pays the 219 ms on the user's critical path.

## Decision
Co-locate them in `us-east-1` by **re-creating the Neon project in `aws-us-east-1`** and keeping Vercel functions in `iad1`.
- The database holds no user data yet: scans are ephemeral, and migrations recreate the schema from `drizzle/`. Moving it now costs one migration run and new connection strings.
- Keeping functions in `iad1` keeps Vercel's default and sits next to Helius' and CoinGecko's US endpoints.

**Owner actions (not done by any agent):**
1. Create a Neon project in `aws-us-east-1` with the same branches (`production`, `dev`).
2. Update `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in Vercel Production and Development, and in the local `.env`.
3. Redeploy `main`. Production migrations run in `scripts/vercel-build.sh` as usual.
4. Re-measure `/api/health` `Server-Timing: db;dur`. The target is a warm median under 20 ms.
5. Delete the old project after the new one serves production.

## Alternatives rejected
- **Set `"regions": ["sin1"]` in `vercel.json` and keep Neon in Singapore.** It's a one-line change, but it moves every Helius and CoinGecko call across the Pacific instead, and those calls outnumber the database round trips in the price step.
- **Leave it as is.** It costs about 37 s of pure latency per median scan in the price step and adds 219 ms to every poll.

## Consequences
The cost to reverse is low: only connection strings and a migration run. Until the owner acts, the code is correct either way. Every database write is already one statement per checkpoint (ADR 0002, M1-02, M1-03), so the region changes latency, not correctness.

## Result (2026-12-06)
- New Neon project `royal-art-90776148` in `aws-us-east-1` (Postgres 18): branch `production` (endpoint `ep-quiet-bonus-bbghew13`) and `dev` (`ep-cold-leaf-bb0bcx6w`). Both migrated (11 tables).
- Vercel Production and Development `DATABASE_URL` / `DATABASE_URL_UNPOOLED` now point at the new branches. The production redeploy's `vercel-build` migrated `ep-quiet-bonus-bbghew13`.
- `/api/health` `Server-Timing: db;dur`: warm 217–223 ms before, 5–9 ms after (target < 20 ms met). Cold first request: 1,466 ms before, 122 ms after.
- The old project `misty-block-75088244` (aws-ap-southeast-1) was deleted after the switch.
- Known: the first request after a Neon compute suspend can exceed the health route's 2 s ping timeout and report `db: down` once (seen once on 2026-12-06, ok on the next request). Same exposure existed before the move.
