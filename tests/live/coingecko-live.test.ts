// M2-02 AC 8, live proof: one call per MarketData method family with the REAL key, through the real
// adapter (bucket, receipts, cache) against the LOCAL docker Postgres. Skipped unless CG_LIVE=1, so it
// never runs in CI or the normal suite. Run once, by hand:
//   CG_LIVE=1 TEST_DATABASE_URL=postgres://postgres:postgres@localhost:<pg port>/unpriced \
//     node --env-file=.env node_modules/vitest/vitest.mjs run tests/live/coingecko-live.test.ts
// Prints numbers only: call counts and the `GET /key` credits before and after. Never the key.
import { writeFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import * as schema from "@/db/schema";
import { resolveLocalDb } from "../helpers/local-db";

const live = process.env.CG_LIVE === "1";
const { url, isLocal } = live ? resolveLocalDb() : { url: "", isLocal: false };

describe.skipIf(!live || !isLocal)("CoinGecko live proof (M2-02 AC 8)", () => {
  const pool = new Pool({ connectionString: url, max: 4 });
  afterAll(async () => pool.end());

  it("one call per method family, /key before and after", async () => {
    const db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    let attempts = 0;
    const m = createCoingeckoMarket({ ...coingeckoEnv(process.env), db, breaker: createBreaker(), onAttempt: () => attempts++ });
    const before = await m.keyUsage();
    const results: Record<string, number> = {};
    const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
    results.walletTrades = (await m.walletTrades("F71rqn4UuBMVWhdE1Yr1aNmkXieTBVitFWyYgNDditV", null, day("2023-12-22"), day("2024-01-20"))).trades.length;
    results.poolTradesRange = (await m.poolTradesRange("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2", new Date("2026-12-01T12:00:00Z"), new Date("2026-12-01T12:01:00Z"))).trades.length;
    results.tokenPools = (await m.tokenPools("H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1", { includeInactive: true })).length;
    results.poolOhlcv = (await m.poolOhlcv("EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx", "minute", 1, new Date(1703301000_000), 100)).length;
    results.tokenPrices = (await m.tokenPrices(["H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"])).filter((p) => p.usd).length;
    results.pool = (await m.pool("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2")).reserveUsd ? 1 : 0;
    results.tokenInfo = (await m.tokenInfo("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm")).decimals ?? -1;
    results.marketChartRange = (await m.marketChartRange("solana", "usd", day("2026-12-01"), day("2026-12-03"), "hourly")).prices.length;
    const after = await m.keyUsage();
    for (const n of Object.values(results)) expect(n).toBeGreaterThan(0);
    const summary = JSON.stringify({
      httpAttempts: attempts,
      methodCalls: Object.keys(results).length + 2,
      rows: results,
      keyUsedBefore: before.keyUsedThisMonth,
      keyUsedAfter: after.keyUsedThisMonth,
      remainingBefore: before.remainingThisMonth,
      remainingAfter: after.remainingThisMonth,
    });
    // Vitest may swallow console output: CG_LIVE_OUT names a file (outside the repo) for the numbers.
    if (process.env.CG_LIVE_OUT) writeFileSync(process.env.CG_LIVE_OUT, `${summary}\n`);
    console.info(summary);
  }, 120_000);
});
