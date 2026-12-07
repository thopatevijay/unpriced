// M3-09: the `ohlc_cache` key includes the side the candles price (the OHLCV `token` param). A base-side and a
// quote-side (here: the quote token's address) candle of the same pool, timeframe and day are stored and read
// separately, so a candle cached for one side is never read as the other.
// Runs against a LOCAL Postgres (TEST_DATABASE_URL); with VITEST_REQUIRE_DB=1 a missing one fails instead of skipping.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readOhlcWindow, writeOhlcWindow, type OhlcWindowKey } from "@/adapters/coingecko/cache";
import type { AnyDb } from "@/adapters/db";
import type { SourcedCandle } from "@/core/market/types";
import { getDb } from "@/db/client";
import { receipts } from "@/db/schema";
import { resolveLocalDb } from "../helpers/local-db";
import { MINTS, SOL, scratchDb } from "./helpers";

const { url: baseUrl, isLocal } = resolveLocalDb();
vi.setConfig({ testTimeout: 30_000, hookTimeout: 120_000 });
let admin: Pool;
let probe: Pool;
const db = (): AnyDb => getDb();

const POOL = "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK";
const DAY = new Date("2024-04-22T00:00:00Z");
const BEFORE = new Date("2024-04-22T05:52:30Z");
const FETCHED = new Date("2026-12-07T12:00:00Z");

const key = (token: string): OhlcWindowKey => ({ pool: POOL, timeframe: "day:1", token, beforeTs: BEFORE, limit: 1000, candleSeconds: 86_400 });
const candle = (close: string, receiptId: number, token?: string): SourcedCandle => ({
  pool: POOL, timeframe: "day:1", ts: DAY, open: close, high: close, low: close, close, volume: "0.060796", receiptId, ...(token ? { token } : {}),
});

async function receipt(token: string): Promise<number> {
  const [row] = await db()
    .insert(receipts)
    .values({ endpoint: `/onchain/networks/solana/pools/${POOL}/ohlcv/day`, params: { token }, fetchedAt: FETCHED, responseSha256: (token === "base" ? "a" : "b").repeat(64) })
    .returning({ id: receipts.id });
  return row!.id;
}

describe.skipIf(!isLocal)("ohlc_cache token side (M3-09)", () => {
  beforeAll(async () => {
    ({ admin, probe } = await scratchDb("unpriced_ohlc_token_test", baseUrl));
  });
  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  it("a base-side and a quote-side candle for the same pool and day are stored and read separately", async () => {
    const baseReceipt = await receipt("base");
    const quoteReceipt = await receipt(SOL);
    // THAD is the base: its USD price; the quote side (SOL) prices SOL. Same pool, timeframe and day.
    await writeOhlcWindow(db(), key("base"), [candle("0.000000013311008579422799", baseReceipt)], baseReceipt, FETCHED);
    await writeOhlcWindow(db(), key(SOL), [candle("153.27", quoteReceipt, SOL)], quoteReceipt, FETCHED);

    const { rows } = await probe.query<{ token: string; c: string }>("SELECT token, c::text FROM ohlc_cache WHERE pool = $1 ORDER BY token", [POOL]);
    expect(rows).toEqual([
      { token: SOL, c: "153.27" },
      { token: "base", c: "0.000000013311008579422799" },
    ]);
    const { rows: windows } = await probe.query<{ n: number }>("SELECT count(*)::int AS n FROM ohlc_cache_windows WHERE pool = $1", [POOL]);
    expect(windows[0]!.n).toBe(2);

    expect(await readOhlcWindow(db(), key("base"))).toEqual([candle("0.000000013311008579422799", baseReceipt)]);
    expect(await readOhlcWindow(db(), key(SOL))).toEqual([candle("153.27", quoteReceipt, SOL)]);
    // A side never cached is a miss, never the other side's candle.
    expect(await readOhlcWindow(db(), key(MINTS.thad))).toBeNull();
  });
});
