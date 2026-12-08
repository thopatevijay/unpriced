# Run paths from the README, on a fresh clone (M5-02)

The README's "How to run" paths 2 and 3, followed on 2026-12-08 by a worker that did not write the README. It used a fresh `git clone` of commit `6f9227d` (branch `feat/m5-02-readme-for-judges-08-12-2026`), Node 24.22.1 and pnpm 10.29.3. Every command ran with `PORT_OFFSET=200` (app 3200, Postgres 5632, replay server 4100), the README's documented way to run beside other checkouts. The worker held no API key.

## Path 1: the hosted app

https://unpriced-wheat.vercel.app. Its production checks (health 200, CSP, demo scan `tz4a7qqjad1frqk90pasqvyjkb0065cq` complete) are in the M4-GATE report on issue #43. The README screenshots were taken from that demo scan with GET requests only.

## Path 2: your own stack

| Step | Result |
|---|---|
| `pnpm install --frozen-lockfile` | exit 0, 9 s. pnpm warned that the build scripts of `@parcel/watcher`, `@swc/core`, `cbor-extract` and `esbuild` were ignored (harmless; the README now says so) |
| `cp .env.example .env` | exit 0. Values were supplied as shell environment variables, and the worker never read or edited `.env` |
| `make db-up` | exit 0, 4 s (Postgres 17 healthy on 5632) |
| `DATABASE_URL_UNPOOLED=… pnpm db:migrate` | exit 0, 2 s |
| `make up` | exit 0, ready in 413 ms |
| `GET /` | 200 (3.9 s, first compile) |
| `GET /api/health` | 200 `{"status":"ok","db":"ok"}` |
| `make down` | clean |

**Not run: a live scan.** A scan on path 2 needs the user's own CoinGecko and Helius keys and spends their quota. This worker had no keys and no budget, so no scan was started. Path 2 is proven up to a running, migrated app that reports a healthy database. The live scan path is proven in production (path 1) and in the M3-GATE local live scans (`docs/evidence/slo.md`, "Measured values").

## Path 3: the keyless end-to-end test

`PORT_OFFSET=200 PG_PORT=5632 env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm test:e2e`

| Run | Result |
|---|---|
| This private repo (CoinGecko recordings present) | **35 passed** in 3.3 min. Replay: CoinGecko 82, Solana 21, injected outages 5, unrecorded 0, real vendor hosts 0. The logged 404 `MarketError` and `ensureFxStep` `FatalError` traces come from the injected outages and are expected |
| Public snapshot simulated (`tests/fixtures/coingecko` removed, ADR 0016) | **2 passed, 33 skipped** in 7.9 s (the axe checks of the landing page and its error state pass). Start-up prints `[replay] replay-set folders absent (ADR 0016): …`. Each skipped test's reason is `RECORD_HINT` (`tests/e2e/replay-set.ts`), which names `pnpm fixtures:record` |

The M4-GATE run of the same suite (local) was 35 passed in 2.3 min (issue #43, M4-GATE report).

Seen during the run: the app process looked up `registry.npmjs.org` (a DNS lookup that is not a vendor host). So a fully offline e2e run is not verified. Logged to BL-01.

## README changes made from this run

- Path 3 also takes `PORT_OFFSET` / `PG_PORT`, and the replay server is at 3900 plus the offset.
- Why `DATABASE_URL_UNPOOLED` is passed inline to `pnpm db:migrate` (drizzle-kit does not read `.env`), and why the database is started and migrated before `make up` (the app then runs in the foreground).
- Where the skip reason shows in the public snapshot, and that the expected outage errors and the pnpm build-script warning are harmless.
