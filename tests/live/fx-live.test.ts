// M2-03 live proof: one year of hourly INR and BRL through the real adapter and FX loader, with the REAL
// key, into a fresh LOCAL database (`unpriced_fx_live`). Skipped unless CG_LIVE=1. Run once, by hand:
//   CG_LIVE=1 CG_LIVE_OUT=$TMPDIR/fx-live.json TEST_DATABASE_URL=postgres://postgres:postgres@localhost:<pg port>/unpriced \
//     node --env-file=.env node_modules/vitest/vitest.mjs run tests/live/fx-live.test.ts
// Prints numbers only: HTTP attempts, market calls per fiat, rows, and `GET /key` before and after.
import { writeFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createFxLoader } from "@/adapters/coingecko/fx-loader";
import * as schema from "@/db/schema";
import { resolveLocalDb } from "../helpers/local-db";

const live = process.env.CG_LIVE === "1";
const { url, isLocal } = live ? resolveLocalDb() : { url: "", isLocal: false };
const LIVE_DB = "unpriced_fx_live";

describe.skipIf(!live || !isLocal)("FX live proof (M2-03): one year of hourly INR and BRL", () => {
  const admin = new Pool({ connectionString: url, max: 1 });
  let pool: Pool | undefined;
  afterAll(async () => {
    await pool?.end();
    await admin.end();
  });

  it("loads 2025-12-01..2026-12-01 for inr and brl", async () => {
    await admin.query(`DROP DATABASE IF EXISTS ${LIVE_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${LIVE_DB}`);
    const u = new URL(url);
    u.pathname = `/${LIVE_DB}`;
    pool = new Pool({ connectionString: u.toString(), max: 4 });
    const db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    let attempts = 0;
    const market = createCoingeckoMarket({ ...coingeckoEnv(process.env), db, breaker: createBreaker(), onAttempt: () => attempts++ });
    const loader = createFxLoader({ market, db });
    const from = new Date("2025-12-01T00:00:00Z");
    const to = new Date("2026-12-01T00:00:00Z");
    const before = await market.keyUsage();
    const inr = await loader.ensureFx("inr", from, to);
    const brl = await loader.ensureFx("brl", from, to);
    const again = await loader.ensureFx("inr", from, to);
    const after = await market.keyUsage();
    expect(inr.rowsWritten).toBeGreaterThan(8000);
    expect(brl.rowsWritten).toBeGreaterThan(8000);
    expect(again.marketCalls).toBe(0);
    const summary = JSON.stringify({
      httpAttemptsInclKey: attempts,
      inr,
      brl,
      inrAgain: again,
      keyUsedBefore: before.keyUsedThisMonth,
      keyUsedAfter: after.keyUsedThisMonth,
    });
    if (process.env.CG_LIVE_OUT) writeFileSync(process.env.CG_LIVE_OUT, `${summary}\n`);
    console.info(summary);
  }, 300_000);
});
