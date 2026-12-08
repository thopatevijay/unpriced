// M2-02 market adapter against a real Postgres (docker): the real SDK, transport, bucket, scan cap,
// receipts and cache, fed by RECORDED CoinGecko responses through an injected fetch (no network, no
// key). Works in its own database (`unpriced_cg_adapter_test_<time>_<hex>`, one per run (stale ones pruned)) so its `coingecko`
// bucket never meets another test's; refuses any non-local host; fails (never skips) under
// VITEST_REQUIRE_DB=1.
import { randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { createCoingeckoMarket, type CoingeckoMarketOptions } from "@/adapters/coingecko/client";
import { COINGECKO_BUCKET_KEY } from "@/adapters/coingecko/limits";
import type { AttemptInfo } from "@/adapters/coingecko/transport";
import { insertScan } from "@/adapters/db";
import { createLogger } from "@/adapters/logging/logger";
import { BudgetExceeded, SchemaMismatch, type MarketData } from "@/core/market/port";
import * as schema from "@/db/schema";
import { fixture, replay, type Replay } from "../helpers/coingecko-replay";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
const TEST_DB = "unpriced_cg_adapter_test";
const BASE = "https://pro-api.coingecko.com/api/v3";
const SENTINEL = `CG-SENTINEL-${randomBytes(8).toString("hex")}`;

const WIF_POOL = "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx";
const LIVE_POOL = "HZFyM5fyt4qUNkUqVpqcEDXT8PzppXDYwPdBNqdTUSkc";
const DEAD_POOL = "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK";
const SOL_USDC = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const DEAD_MINT = "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1";
const WIF_MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const OLD_WALLET = "F71rqn4UuBMVWhdE1Yr1aNmkXieTBVitFWyYgNDditV";

const logLines: string[] = [];
const logger = createLogger({
  level: "info",
  destination: new Writable({ write: (c: Buffer, _e, done) => (logLines.push(c.toString()), done()) }),
});

describe.skipIf(!isLocal)("CoinGecko market adapter (M2-02)", () => {
  let admin: Pool;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;

  beforeAll(async () => {
    const scratch = await createScratch(baseUrl, TEST_DB);
    admin = scratch.admin;
    const url = new URL(scratch.url);
    pool = new Pool({ connectionString: url.toString(), max: 25 });
    db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.end();
  });

  function market(r: Replay, over: Partial<CoingeckoMarketOptions> = {}): MarketData {
    return createCoingeckoMarket({
      apiKey: SENTINEL,
      baseUrl: BASE,
      db,
      fetch: r.fetch,
      breaker: createBreaker(),
      logger,
      sleep: async () => {},
      rpmLimit: 6000,
      ...over,
    });
  }

  const count = async (table: string, where = "true"): Promise<number> =>
    Number((await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n);

  describe("AC 1: every port method replays a recorded response into domain types", () => {
    it("walletTrades (30-day window) and its receipt", async () => {
      const r = replay(fixture("wallet-trades/old-wallet-2023-12-22.json"));
      const out = await market(r).walletTrades(OLD_WALLET, null, new Date("2023-12-22T00:00:00Z"), new Date("2024-01-20T00:00:00Z"));
      expect(out.trades).toHaveLength(5);
      expect(out.receiptIds).toHaveLength(1);
      expect(r.requests[0]?.url.searchParams.get("per_page")).toBe("300");
      const [receipt] = await db.select().from(schema.receipts).where(eq(schema.receipts.id, out.receiptIds[0]!));
      expect(receipt?.endpoint).toBe(`/onchain/networks/solana/wallets/${OLD_WALLET}/trades`);
      expect(receipt?.responseSha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("walletTrades pages until next_cursor is null, passing the cursor back unchanged", async () => {
      // Page 1 is a recording with a cursor; page 2 a recording whose next_cursor is null, served on page 1's path.
      const page1 = fixture("wallet-trades/pump-trader-recent.json");
      const paged = replay(page1, { ...fixture("wallet-trades/old-wallet-2023-12-22.json"), path: page1.path });
      const wallet = "4PHFronnWowjfFWZDWdRqSFmsHfUQL6K7sD5t8M1D2mJ";
      const out = await market(paged).walletTrades(wallet, null, new Date("2026-11-29T00:00:00Z"), new Date("2026-12-05T00:00:00Z"));
      expect(paged.requests).toHaveLength(2);
      expect(paged.requests[0]?.url.searchParams.get("cursor")).toBeNull();
      expect(paged.requests[1]?.url.searchParams.get("cursor")).toBe("REDACTED_OPAQUE_CURSOR");
      expect(out.receiptIds).toHaveLength(2);
      expect(out.trades).toHaveLength(7 + 5);
    });

    it("walletTrades refuses a window over 30 days without a call", async () => {
      const r = replay();
      const err = await market(r).walletTrades(OLD_WALLET, null, new Date("2023-11-22T00:00:00Z"), new Date("2024-01-20T00:00:00Z")).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: "invalid_request" });
      expect(r.requests).toHaveLength(0);
    });

    it("poolTradesRange", async () => {
      const r = replay(fixture("pool-trades-range/floor-2026-05-01.json"));
      const out = await market(r).poolTradesRange(SOL_USDC, new Date(1777593600_000), new Date(1777594200_000));
      expect(out.trades).toHaveLength(5);
      expect(out.trades[0]).toMatchObject({ pool: SOL_USDC });
      expect(r.requests[0]?.url.searchParams.get("from")).toBe("1777593600");
    });

    it("tokenPools (include_inactive_source)", async () => {
      const r = replay(fixture("inactive-source/token-pools-inactive.json"));
      const pools = await market(r).tokenPools(DEAD_MINT, { includeInactive: true });
      expect(pools.find((p) => p.address === DEAD_POOL)?.dex).toBe("raydium");
      expect(r.requests[0]?.url.searchParams.get("include_inactive_source")).toBe("true");
    });

    it("poolOhlcv", async () => {
      const r = replay(fixture("pool-ohlcv/bonding-curve-old-day.json"));
      const candles = await market(r).poolOhlcv("4iJBde3Yi7QW8moNYwDGnkq9hAdDHK4E8GVysBE5kvJq", "day", 1, new Date(1796000000_000), 1000);
      expect(candles.length).toBeGreaterThan(0);
      expect(candles[0]?.timeframe).toBe("day:1");
      expect(candles[0]?.close).toMatch(/^\d+(\.\d+)?$/);
    });

    it("tokenPrices", async () => {
      const r = replay(fixture("inactive-source/simple-price-inactive.json"));
      const [p] = await market(r).tokenPrices([DEAD_MINT]);
      expect(p?.lastTradeAt?.toISOString()).toBe("2024-04-22T05:52:30.000Z");
      expect(r.requests[0]?.url.searchParams.get("include_inactive_source")).toBe("true");
      expect(r.requests[0]?.url.searchParams.get("include_total_reserve_in_usd")).toBe("true");
    });

    it("pool, with dex and liquidity on its receipt", async () => {
      const r = replay(fixture("pool-data/dead-pool.json"));
      const info = await market(r).pool(DEAD_POOL);
      expect(info).toMatchObject({ dex: "raydium", baseToken: DEAD_MINT });
      const [receipt] = await db.select().from(schema.receipts).where(eq(schema.receipts.id, info.receiptId));
      expect(receipt).toMatchObject({ pool: DEAD_POOL, dex: "raydium", liquidityUsd: info.reserveUsd });
      expect(receipt?.publicLinks[0]?.url).toBe(`https://www.geckoterminal.com/solana/pools/${DEAD_POOL}`);
    });

    it("tokenInfo, with a CoinGecko link on its receipt", async () => {
      const r = replay(fixture("token-info/wif.json"));
      const info = await market(r).tokenInfo(WIF_MINT);
      expect(info.coingeckoCoinId).toBe("dogwifcoin");
      const [receipt] = await db.select().from(schema.receipts).where(eq(schema.receipts.id, info.receiptId));
      expect(receipt?.publicLinks.map((l) => l.url)).toContain("https://www.coingecko.com/en/coins/dogwifcoin");
    });

    it("marketChartRange", async () => {
      const r = replay(fixture("market-chart-range/solana-eur-hourly.json"));
      const chart = await market(r).marketChartRange("solana", "EUR", new Date(1788998400_000), new Date(1796428800_000), "hourly");
      expect(chart.vsCurrency).toBe("eur");
      expect(chart.prices.length).toBeGreaterThan(2);
      expect(r.requests[0]?.url.searchParams.get("interval")).toBe("hourly");
    });

    it("keyUsage (no receipt)", async () => {
      const before = await count("receipts");
      const r = replay(fixture("key/key.json"));
      const usage = await market(r).keyUsage();
      expect(usage.monthlyCredit).toBe(500000);
      expect(await count("receipts")).toBe(before);
    });
  });

  it("AC 2: a recorded body with a field removed is a typed SchemaMismatch and nothing is cached", async () => {
    const broken = fixture("pool-ohlcv/dead-pool-second.json", (b) => {
      delete (b as { data: { attributes: Record<string, unknown> } }).data.attributes.ohlcv_list;
      return b;
    });
    const r = replay(broken);
    const err = await market(r).poolOhlcv(DEAD_POOL, "second", 1, new Date(1713765600_000), 1000).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SchemaMismatch);
    expect(err).toMatchObject({ code: "schema_mismatch", issues: ["data.attributes.ohlcv_list"] });
    expect((err as SchemaMismatch).receipt.endpoint).toBe(`/onchain/networks/solana/pools/${DEAD_POOL}/ohlcv/second`);
    expect((err as SchemaMismatch).receipt.responseSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await count("ohlc_cache", `pool = '${DEAD_POOL}'`)).toBe(0);
    expect(await count("ohlc_cache_windows", `pool = '${DEAD_POOL}'`)).toBe(0);
  });

  it("AC 3: at CG_RPM_LIMIT=5, 5 concurrent calls go at once and the 6th waits for the oldest to leave the 60 s window (ADR 0017)", async () => {
    await db.delete(schema.rateBuckets).where(eq(schema.rateBuckets.key, COINGECKO_BUCKET_KEY));
    const grants: Date[] = [];
    const waits: number[] = [];
    const r = replay(fixture("key/key.json"));
    const m = market(r, {
      rpmLimit: 5,
      random: () => 1,
      // A waiter's sleep moves the logged grants 61 s into the past instead of waiting a minute.
      sleep: async (ms) => {
        waits.push(ms);
        await pool.query("UPDATE rate_buckets SET grants = array(SELECT g - interval '61 seconds' FROM unnest(grants) g) WHERE key = $1", [COINGECKO_BUCKET_KEY]);
      },
      onAttempt: (a: AttemptInfo) => grants.push(a.grantedAt),
    });
    await Promise.all(Array.from({ length: 5 }, () => m.keyUsage()));
    expect(waits).toEqual([]);
    const times = grants.map((g) => g.getTime());
    expect(Math.max(...times) - Math.min(...times)).toBeLessThan(2_000);
    await m.keyUsage();
    expect(r.requests).toHaveLength(6);
    // One wait, for the rest of the 60.5 s span: the limit is per minute, not per second.
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThan(55_000);
    expect(waits[0]).toBeLessThanOrEqual(60_500);
  });

  it("AC 5: with SCAN_MAX_CG_CALLS=3 the 4th call of the scan is BudgetExceeded and cg_calls == 3", async () => {
    const scanId = randomBytes(16).toString("hex");
    await insertScan(db, { id: scanId, wallet: OLD_WALLET });
    const r = replay(fixture("key/key.json"));
    const m = market(r, { scanId, maxCallsPerScan: 3 });
    for (let i = 0; i < 3; i++) await m.keyUsage();
    const err = await m.keyUsage().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetExceeded);
    expect(err).toMatchObject({ code: "budget_exceeded", cap: 3 });
    expect(r.requests).toHaveLength(3);
    const [row] = await db.select({ cgCalls: schema.scans.cgCalls }).from(schema.scans).where(eq(schema.scans.id, scanId));
    expect(row?.cgCalls).toBe(3);
  });

  describe("AC 6: OHLCV cache", () => {
    it("a candle older than 3 days is read from ohlc_cache on the second request with 0 network calls", async () => {
      const r = replay(fixture("pool-ohlcv/wif-2023-12-23-second.json"));
      const m = market(r);
      const first = await m.poolOhlcv(WIF_POOL, "second", 1, new Date(1703301000_000), 1000);
      expect(r.requests).toHaveLength(1);
      const second = await m.poolOhlcv(WIF_POOL, "second", 1, new Date(1703301000_000), 1000);
      expect(r.requests).toHaveLength(1);
      expect(second).toEqual(first);
      expect(second[0]?.receiptId).toBe(first[0]?.receiptId);
    });

    it("a candle from today is re-fetched", async () => {
      // Fetched on 2026-12-05 15:00Z, an hour after the candle: it is not immutable yet.
      const r = replay(fixture("pool-ohlcv/bonding-curve-live-second.json"));
      const m = market(r, { now: () => new Date("2026-12-05T15:00:00Z") });
      await m.poolOhlcv(LIVE_POOL, "second", 1, new Date(1796480000_000), 1000);
      await m.poolOhlcv(LIVE_POOL, "second", 1, new Date(1796480000_000), 1000);
      expect(r.requests).toHaveLength(2);
    });

    it("trade prices of single-hop trades older than 3 days are cached with their receipt; multi-hop are not", async () => {
      const r = replay(fixture("wallet-trades/old-wallet-2023-12-22.json"));
      const m = market(r);
      const { trades } = await m.walletTrades(OLD_WALLET, null, new Date("2023-12-22T00:00:00Z"), new Date("2024-01-20T00:00:00Z"));
      const cached = await m.cachedTradePrices(trades.map((t) => t.txSignature));
      const multiHop = trades.filter((t) => trades.filter((u) => u.txSignature === t.txSignature).length > 1);
      for (const t of multiHop) expect(cached.has(t.txSignature)).toBe(false);
      const single = trades.filter((t) => !multiHop.includes(t));
      expect(single.length).toBeGreaterThan(0);
      for (const t of single) expect(cached.get(t.txSignature)).toMatchObject({ fromTokenUsd: t.fromPriceUsd, receiptId: t.receiptId });
    });
  });

  it("AC 7: the sentinel key never reaches receipts, cache rows, logs or error messages", async () => {
    const errors: unknown[] = [];
    const r = replay(
      fixture("wallet-trades/old-wallet-2023-12-22.json"),
      fixture("pool-trades-range/floor-2026-05-01.json"),
      fixture("inactive-source/token-pools-inactive.json"),
      fixture("pool-ohlcv/wif-2023-12-23-minute.json"),
      fixture("inactive-source/simple-price-inactive.json"),
      fixture("pool-data/sol-usdc-raydium.json"),
      fixture("token-info/dead-thad.json"),
      fixture("market-chart-range/solana-ngn-hourly.json"),
      fixture("key/key.json"),
    );
    const m = market(r);
    await m.walletTrades(OLD_WALLET, DEAD_MINT, new Date("2023-12-22T00:00:00Z"), new Date("2024-01-20T00:00:00Z"));
    await m.poolTradesRange(SOL_USDC, new Date(1777593600_000), new Date(1777594200_000));
    await m.tokenPools(DEAD_MINT, { includeInactive: true });
    await m.poolOhlcv(WIF_POOL, "minute", 1, new Date(1703301000_000), 1000);
    await m.tokenPrices([DEAD_MINT]);
    await m.pool(SOL_USDC);
    await m.tokenInfo(DEAD_MINT);
    await m.marketChartRange("solana", "ngn", new Date(1788998400_000), new Date(1796428800_000), "hourly");
    await m.keyUsage();
    // Error paths: a 401, a plan-restricted 401/10005, a schema mismatch.
    const bad = replay(
      fixture("errors/401-bad-key.json"),
      fixture("errors/plan-restricted-interval-5m.json"),
      fixture("pool-ohlcv/dead-pool-day.json", () => ({ data: null })),
    );
    const mb = market(bad);
    errors.push(await mb.keyUsage().catch((e: unknown) => e));
    errors.push(await mb.marketChartRange("solana", "usd", new Date(1796000000_000), new Date(1796086400_000), "hourly").catch((e: unknown) => e));
    errors.push(await mb.poolOhlcv(DEAD_POOL, "day", 1, new Date(1796000000_000), 1000).catch((e: unknown) => e));

    // The sentinel was really in play: every request carried it, in the header only.
    for (const req of [...r.requests, ...bad.requests]) {
      expect(req.headers.get("x-cg-pro-api-key")).toBe(SENTINEL);
      expect(req.url.toString()).not.toContain(SENTINEL);
    }
    const dump = async (table: string) => JSON.stringify((await pool.query(`SELECT * FROM ${table}`)).rows);
    for (const table of ["receipts", "ohlc_cache", "ohlc_cache_windows", "trade_price_cache", "rate_buckets", "scans"]) {
      expect(await dump(table), table).not.toContain(SENTINEL);
    }
    expect(errors).toHaveLength(3);
    for (const e of errors) {
      expect(e).toBeInstanceOf(Error);
      expect(`${String((e as Error).message)} ${JSON.stringify(e)} ${(e as Error).stack}`).not.toContain(SENTINEL);
    }
    expect(logLines.length).toBeGreaterThan(10);
    expect(logLines.join("")).not.toContain(SENTINEL);
    expect(await count("receipts", "params::text ILIKE '%api%key%'")).toBe(0);
  });
});
