// M2-03 FX loader and the read-time fiat API against a real Postgres (docker), fed by RECORDED CoinGecko
// `market_chart/range` responses (tests/fixtures/coingecko/market-chart-range/market_chart_*.json, solana
// hourly 2026-11-01..03 in usd/inr/brl) through the real SDK, transport and adapter (no network, no key).
// Own database (`unpriced_fx_test_<time>_<hex>`, one per run (stale ones pruned)); fails (never skips) under VITEST_REQUIRE_DB=1.
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { and, asc, eq, type SQL } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createFxLoader, FX_SOURCE_PATH, type FxLoader } from "@/adapters/coingecko/fx-loader";
import { insertScan, upsertEvents, upsertFxHourly, upsertLegs, upsertPriceAssignments, upsertReceipt } from "@/adapters/db";
import { createLogger } from "@/adapters/logging/logger";
import { createScanHandlers } from "@/app/api/scans/handlers";
import { mulDecimal } from "@/core/pricing/fx";
import type { Fiat } from "@/core/pricing/currencies";
import { eventsResponseSchema, scanStatusResponseSchema } from "@/core/scans/api-schemas";
import { newScanId } from "@/core/scans/ids";
import * as schema from "@/db/schema";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
const TEST_DB = "unpriced_fx_test";
const BASE = "https://pro-api.coingecko.com/api/v3";
const DIR = "tests/fixtures/coingecko/market-chart-range";
const FROM = new Date("2026-11-01T00:00:00Z");
const TO = new Date("2026-11-03T00:00:00Z");
const NOW = () => new Date("2026-12-06T12:00:00Z");
const WALLET = "F71rqn4UuBMVWhdE1Yr1aNmkXieTBVitFWyYgNDditV";
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const sig = (c: string) => c.repeat(88);

type Chart = { prices: [number, number][] };
const recorded = (vs: string): Chart => JSON.parse(readFileSync(`${DIR}/market_chart_${vs}.json`, "utf8")) as Chart;

/** Serves the recorded body for the request's `vs_currency`, counting every request. */
function chartReplay() {
  const requests: URL[] = [];
  const doFetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url);
    const vs = url.searchParams.get("vs_currency") ?? "";
    const body = readFileSync(`${DIR}/market_chart_${vs}.json`, "utf8");
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetch: doFetch as typeof fetch, requests };
}

const sink = new Writable({ write: (_c, _e, done) => done() });
const logger = createLogger({ level: "info", destination: sink });

describe.skipIf(!isLocal)("FX hourly loader and read-time fiat (M2-03)", () => {
  let admin: Pool;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  const cg = chartReplay();

  beforeAll(async () => {
    const scratch = await createScratch(baseUrl, TEST_DB);
    admin = scratch.admin;
    const url = new URL(scratch.url);
    pool = new Pool({ connectionString: url.toString(), max: 10 });
    db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const market = createCoingeckoMarket({ apiKey: "CG-TEST-NOT-A-KEY", baseUrl: BASE, db, fetch: cg.fetch, breaker: createBreaker(), logger, sleep: async () => {}, rpmLimit: 6000 });
    loader = createFxLoader({ market, db, now: NOW, logger });
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.end();
  });

  let loader: FxLoader;
  const rows = (fiat: string) =>
    db.select().from(schema.fxHourly).where(eq(schema.fxHourly.fiat, fiat)).orderBy(asc(schema.fxHourly.hour));

  it("AC 1: replayed usd + inr give one row per hour whose ratio is inr/usd to 10 significant figures", async () => {
    const out = await loader.ensureFx("inr", FROM, TO);
    expect(out).toMatchObject({ hours: 49, missing: 49, chunks: 1, marketCalls: 2, rowsWritten: 49 });
    expect(cg.requests.map((u) => u.searchParams.get("vs_currency")).sort()).toEqual(["inr", "usd"]);
    expect(cg.requests[0]?.searchParams.get("interval")).toBe("hourly");

    const usd = new Map(recorded("usd").prices.map(([t, v]) => [t, v]));
    const inr = recorded("inr").prices;
    const stored = await rows("inr");
    expect(stored).toHaveLength(inr.length);
    for (const [i, [t, v]] of inr.entries()) {
      const row = stored[i]!;
      expect(row.hour.getTime()).toBe(t);
      expect(Number(row.usdToFiat).toPrecision(10)).toBe((v / usd.get(t)!).toPrecision(10));
      expect(row.sourcePath).toBe(FX_SOURCE_PATH);
      expect(row.sourceParams).toMatchObject({ vs_currency: "inr", from: "1793491200", to: "1793664000", interval: "hourly" });
      expect(JSON.stringify(row.sourceParams)).not.toContain("CG-TEST");
    }
  });

  it("fetches only missing hours; USD windows are shared across fiats in one loader", async () => {
    const before = cg.requests.length;
    expect(await loader.ensureFx("inr", FROM, TO)).toMatchObject({ missing: 0, marketCalls: 0 });
    expect(await loader.ensureFx("brl", FROM, TO)).toMatchObject({ missing: 49, marketCalls: 1, rowsWritten: 49 });
    expect(await loader.ensureFx("usd", FROM, TO)).toMatchObject({ marketCalls: 0, rowsWritten: 0 });
    expect(cg.requests.length - before).toBe(1);
  });

  it("an hour older than 3 days is immutable; a recent hour is refreshed", async () => {
    const recent = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000);
    const row = (hour: Date, v: string) => ({ fiat: "inr", hour, usdToFiat: v, sourcePath: FX_SOURCE_PATH, sourceParams: {} });
    await upsertFxHourly(db, [row(FROM, "1"), row(recent, "90")]);
    await upsertFxHourly(db, [row(recent, "91")]);
    const get = async (h: Date) => (await db.select().from(schema.fxHourly).where(and(eq(schema.fxHourly.fiat, "inr"), eq(schema.fxHourly.hour, h))))[0]?.usdToFiat;
    expect(Number(await get(FROM))).not.toBe(1);
    expect(await get(recent)).toBe("91");
    await db.delete(schema.fxHourly).where(and(eq(schema.fxHourly.fiat, "inr"), eq(schema.fxHourly.hour, recent)));
  });

  async function seedScan(times: Date[]): Promise<string> {
    const scanId = newScanId();
    await insertScan(db, { id: scanId, wallet: WALLET });
    const receiptId = await upsertReceipt(db, {
      endpoint: "/onchain/networks/solana/wallets/{wallet}/trades",
      params: { scan: scanId },
      fetchedAt: NOW(),
      responseSha256: "0".repeat(64),
      pool: null, dex: null, block: null, candleTs: null, liquidityUsd: null, publicLinks: [],
    });
    const keys = await upsertEvents(db, scanId, times.map((t, i) => ({ signature: sig("abcdefgh"[i]!), ixIndex: 0, slot: 1000 + i, blockTime: t, kind: "swap" as const, notes: null })));
    for (const k of keys) {
      const [solLeg, usdcLeg] = await upsertLegs(db, k.id, [
        { n: 0, mint: WSOL, rawAmount: "1500000000", decimals: 9, direction: "out", uiMultiplier: null, role: "trade" },
        { n: 1, mint: USDC, rawAmount: "250000000", decimals: 6, direction: "in", uiMultiplier: null, role: "trade" },
      ]);
      await upsertPriceAssignments(db, [
        { legId: solLeg!, tier: "own_fill", usdUnitPrice: "166.6666666666", receiptId, reason: null },
        { legId: usdcLeg!, tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "no_market" },
      ]);
    }
    return scanId;
  }

  function api(readDb: () => NodePgDatabase<typeof schema> = () => db) {
    const started = { scans: 0, fx: [] as { fiat: string; from: Date; to: Date }[] };
    const handlers = createScanHandlers({
      db: readDb,
      jobRunner: async () => ({ start: async () => (started.scans++, { runId: "scan-run" }) }),
      fxRunner: async () => ({ start: async (fiat, from, to) => (started.fx.push({ fiat, from, to }), { runId: "fx-run" }) }),
      checkBot: async () => "human",
      logger,
      dailyCap: () => 100,
      now: NOW,
    });
    const read = async (scanId: string, fiat?: string) => handlers.listEvents(scanId, new URL(`http://x/api/scans/${scanId}/events${fiat ? `?fiat=${fiat}` : ""}`));
    return { started, read, status: (scanId: string) => handlers.get(scanId) };
  }

  it("AC 4: reading one scan in inr then brl starts no scan and makes no CoinGecko call", async () => {
    const scanId = await seedScan([new Date("2026-11-01T05:30:00Z"), new Date("2026-11-02T10:59:00Z")]);
    const { started, read } = api();
    const before = cg.requests.length;
    const values: Record<string, string[]> = {};
    for (const fiat of ["inr", "brl"] as Fiat[]) {
      const res = await read(scanId, fiat);
      expect(res.status).toBe(200);
      const body = eventsResponseSchema.parse(await res.json());
      expect(body).toMatchObject({ fiat, fxLabel: "FX: hourly, CoinGecko", fxStatus: "ready" });
      const rates = new Map((await rows(fiat)).map((r) => [r.hour.getTime(), r.usdToFiat]));
      values[fiat] = body.events.map((e) => {
        const [sol, usdc] = e.legs;
        expect(usdc?.price).toMatchObject({ tier: "needs_review", usdUnitPrice: null, fiatUnitPrice: null, fx: null });
        const hour = Math.floor(new Date(e.blockTime).getTime() / 3_600_000) * 3_600_000;
        expect(sol?.price).toMatchObject({ tier: "own_fill", usdUnitPrice: "166.6666666666", fx: "ok", rateHour: new Date(hour).toISOString() });
        expect(sol?.price?.fiatUnitPrice).toBe(mulDecimal("166.6666666666", rates.get(hour)!));
        return sol!.price!.fiatUnitPrice!;
      });
    }
    expect(values.inr).not.toEqual(values.brl);
    expect(cg.requests.length).toBe(before);
    expect(started).toEqual({ scans: 0, fx: [] });

    const usd = eventsResponseSchema.parse(await (await read(scanId)).json());
    expect(usd).toMatchObject({ fiat: "usd", fxStatus: "ready" });
    expect(usd.events[0]?.legs[0]?.price).toMatchObject({ fiatUnitPrice: "166.6666666666", fx: "ok", rateHour: null });
  });

  it("missing rates: USD with fx_gap, one background load, no CoinGecko call in the request", async () => {
    const scanId = await seedScan([new Date("2026-11-01T05:30:00Z"), new Date("2026-11-20T08:15:00Z")]);
    const { started, read } = api();
    const before = cg.requests.length;
    const body = eventsResponseSchema.parse(await (await read(scanId, "eur")).json());
    expect(body).toMatchObject({ fiat: "eur", fxStatus: "loading", fxLabel: "FX: hourly, CoinGecko" });
    expect(body.events.map((e) => e.legs[0]?.price?.fx)).toEqual(["fx_gap", "fx_gap"]);
    expect(body.events[0]?.legs[0]?.price).toMatchObject({ usdUnitPrice: "166.6666666666", fiatUnitPrice: null });
    expect(started.fx).toEqual([{ fiat: "eur", from: new Date("2026-11-01T05:00:00Z"), to: new Date("2026-11-20T08:00:00Z") }]);

    // A second read while the load runs starts nothing new.
    expect(eventsResponseSchema.parse(await (await read(scanId, "eur")).json()).fxStatus).toBe("loading");
    expect(started.fx).toHaveLength(1);

    // inr is loaded for 1 Nov only: the 20 Nov event is a gap, never filled from another hour.
    const inr = eventsResponseSchema.parse(await (await read(scanId, "inr")).json());
    expect(inr.events.map((e) => e.legs[0]?.price?.fx)).toEqual(["ok", "fx_gap"]);
    expect(cg.requests.length).toBe(before);
    expect(started.scans).toBe(0);
  });

  /**
   * The db, except that right after the FIRST raw query whose SQL contains `marker` returns, `between` runs once:
   * a background write landing between two reads of one request, at a fixed point (no timing involved).
   */
  function interleaved(marker: string, between: () => Promise<unknown>): NodePgDatabase<typeof schema> {
    const dialect = new PgDialect();
    let fired = false;
    return new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "execute") return Reflect.get(target, prop, receiver) as unknown;
        return async (query: SQL) => {
          const result = await target.execute(query);
          if (!fired && dialect.sqlToQuery(query).sql.includes(marker)) {
            fired = true;
            await between();
          }
          return result;
        };
      },
    });
  }

  // BL-01 7545350077: the client stops polling on "ready", so a "ready" page must never carry a value read before the
  // rates were in. The "load" is the real loader on the recorded brl responses, finishing between two reads.
  async function brlLoadPending(): Promise<() => Promise<unknown>> {
    await db.delete(schema.fxHourly).where(eq(schema.fxHourly.fiat, "brl"));
    return () => loader.ensureFx("brl", FROM, TO);
  }
  type Page = { fxStatus: string; events: { legs: { price?: { fx: string | null } | null }[] }[] };
  const readyMeansConverted = (body: Page) => body.fxStatus !== "ready" || body.events.every((e) => e.legs.every((l) => l.price?.fx !== "fx_gap"));

  it("race: rates landing after the values were read never answer ready with USD fallbacks", async () => {
    const scanId = await seedScan([new Date("2026-11-01T05:30:00Z"), new Date("2026-11-02T10:59:00Z")]);
    const load = await brlLoadPending();
    const { read, started } = api(() => interleaved("fx.usd_to_fiat", load));
    const body = eventsResponseSchema.parse(await (await read(scanId, "brl")).json());
    expect(body.events.map((e) => e.legs[0]?.price?.fx)).toEqual(["fx_gap", "fx_gap"]);
    expect(readyMeansConverted(body)).toBe(true);
    expect(body.fxStatus).toBe("loading");
    expect(started.fx).toHaveLength(1);
    // The client keeps polling on "loading": the next read is ready, with every rate applied.
    const next = eventsResponseSchema.parse(await (await api().read(scanId, "brl")).json());
    expect(next.fxStatus).toBe("ready");
    expect(next.events.map((e) => e.legs[0]?.price?.fx)).toEqual(["ok", "ok"]);
  });

  it("race: rates landing after the status check answer loading with converted values (polling goes on)", async () => {
    const scanId = await seedScan([new Date("2026-11-01T05:30:00Z"), new Date("2026-11-02T10:59:00Z")]);
    const load = await brlLoadPending();
    const { read } = api(() => interleaved("NOT EXISTS", load));
    const body = eventsResponseSchema.parse(await (await read(scanId, "brl")).json());
    expect(readyMeansConverted(body)).toBe(true);
    expect(body.fxStatus).toBe("loading");
    expect(body.events.map((e) => e.legs[0]?.price?.fx)).toEqual(["ok", "ok"]);
  });

  // BL-01 7443773741 item 1: the denominator of "Token movements priced {priced} of {total}" during pricing.
  it("status API: legsTotal is null while reading, the stored legs once read, then the price step's own total", async () => {
    const scanId = await seedScan([new Date("2026-11-01T05:30:00Z"), new Date("2026-11-02T10:59:00Z")]);
    const { status } = api();
    const legsTotal = async () => scanStatusResponseSchema.parse(await (await status(scanId)).json()).legsTotal;
    const setScan = (set: Partial<typeof schema.scans.$inferInsert>) => db.update(schema.scans).set(set).where(eq(schema.scans.id, scanId));

    await setScan({ status: "reading" });
    expect(await legsTotal()).toBeNull();
    await setScan({ status: "pricing", historyCoverage: "complete", legsPriced: 1 });
    expect(await legsTotal()).toBe(4); // 2 events × 2 legs, counted from the stored legs
    // Once pricing has finished, its coverage total is used as is (no count in the request).
    await setScan({ status: "recording", pricingCoverage: { legsTotal: 3 } });
    expect(await legsTotal()).toBe(3);
  });

  it("AC 5: an unsupported fiat is 400 unsupported_fiat", async () => {
    const scanId = await seedScan([new Date("2026-11-01T05:30:00Z")]);
    const { read } = api();
    for (const fiat of ["xyz", "ghs", "kzt", "btc"]) {
      const res = await read(scanId, fiat);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "unsupported_fiat" });
    }
    expect((await read(scanId, "INR")).status).toBe(200);
  });
});
