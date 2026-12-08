// M2-06 price step against docker Postgres, replaying recorded Helius (M0-03) and CoinGecko (M2-06 recordings,
// tests/fixtures/coingecko/price-scan-*) responses: no network, no key. Runs when TEST_DATABASE_URL (or
// DATABASE_URL_UNPOOLED) is a LOCAL Postgres; with VITEST_REQUIRE_DB=1 a missing one fails instead of skipping.
// In the `workflow` vitest project: the end-to-end and budget tests drive the real Workflow on the Local World.
import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { advanceScan, getScan, insertScan, type AnyDb } from "@/adapters/db";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createHeliusClient } from "@/adapters/helius/client";
import { createLogger } from "@/adapters/logging/logger";
import { workflowJobRunner } from "@/adapters/workflow/job-runner";
import type { MarketData } from "@/core/market/port";
import { newScanId } from "@/core/scans/ids";
import { MAX_STEPS_PER_SCAN } from "@/core/scans/limits";
import type { Scan } from "@/core/scans/types";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { runPriceChunk, type PriceDeps } from "@/workflows/price";
import { runReadChunk } from "@/workflows/read-history";
import { scanReplayFetch, startScanReplayServer } from "../helpers/coingecko-scan-replay";
import { replayFetch, startReplayServer, WALLET_SCRIPTS } from "../helpers/helius-replay";
import { resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
const TEST_DB = "unpriced_price_step_test";
const SENTINEL_KEY = `m206-sentinel-${randomBytes(8).toString("hex")}`;
const M1_WALLET = { label: "token2022-holder", fixtures: "price-scan-2gvbc7up" } as const;
const RICH_WALLET = { label: "pumpfun-trader", fixtures: "price-scan-3v1tqulu" } as const;
const log = createLogger({ level: "silent" });
/**
 * The replayed client's clock (BL-01 7504151506). Its trades are of 2026-12-04/05; pinned 3+ days later, every
 * single-hop trade is immutable at fetch and goes to trade_price_cache, so the resume test always exercises the
 * cached-trade path (it did only from 2026-12-08 on when the clock was today's).
 */
const REPLAY_NOW = new Date("2026-12-10T00:00:00Z");

let probe: Pool;
const db = (): AnyDb => getDb();

/** Each scan starts from empty CoinGecko caches, so its plan is the recorded one (no cache hit changes it). */
async function clearCaches(): Promise<void> {
  await probe.query("TRUNCATE trade_price_cache, ohlc_cache, ohlc_cache_windows");
}

async function readScan(label: string): Promise<string> {
  await clearCaches();
  const { address, script } = WALLET_SCRIPTS[label]!;
  const id = newScanId();
  await insertScan(db(), { id, wallet: address, status: "pricing" });
  const client = createHeliusClient({ rpcUrl: "https://mainnet.helius-rpc.com/?api-key=replay", fetch: replayFetch(script).fetch });
  while (!(await runReadChunk({ db: db(), client, log, maxTransactions: 20_000 }, id, false)).done);
  return id;
}

/** The legs of the scan's non-spam events, and the assignments on them. */
async function legCoverage(scanId: string) {
  const { rows } = await probe.query<{ legs: number; assigned: number; spam_legs: number; unreceipted: number; budget: number }>(
    `SELECT count(*) FILTER (WHERE e.kind <> 'spam')::int AS legs,
            count(pa.leg_id) FILTER (WHERE e.kind <> 'spam')::int AS assigned,
            count(*) FILTER (WHERE e.kind = 'spam')::int AS spam_legs,
            count(*) FILTER (WHERE pa.tier <> 'needs_review' AND (pa.receipt_id IS NULL OR pa.receipt_detail IS NULL))::int AS unreceipted,
            count(*) FILTER (WHERE pa.reason = 'budget')::int AS budget
     FROM legs l JOIN events e ON e.id = l.event_id LEFT JOIN price_assignments pa ON pa.leg_id = l.id
     WHERE e.scan_id = $1`,
    [scanId],
  );
  return rows[0]!;
}

async function assignmentCount(scanId: string): Promise<number> {
  const { rows } = await probe.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM price_assignments pa JOIN legs l ON l.id = pa.leg_id JOIN events e ON e.id = l.event_id WHERE e.scan_id = $1",
    [scanId],
  );
  return rows[0]!.n;
}

/**
 * These price-scan recordings hold no responses for M3-01's recording step: its `tokens/multi` request is the one
 * miss, so the step makes no per-mint request, every record lists its facts in coverage and the scan ends `partial`
 * (tests/records/ proves the records themselves). Every other request must be answered from the recording.
 */
function expectOnlyRecordingMisses(misses: readonly string[]): void {
  expect(misses.filter((m) => !m.includes("/tokens/multi/"))).toEqual([]);
  expect(misses.length).toBeLessThanOrEqual(1);
}

async function waitTerminal(id: string, ms = 50_000): Promise<Scan | undefined> {
  let scan = await getScan(db(), id);
  for (const until = Date.now() + ms; Date.now() < until && !["complete", "partial", "failed"].includes(scan?.status ?? ""); ) {
    await new Promise((r) => setTimeout(r, 200));
    scan = await getScan(db(), id);
  }
  return scan;
}

/** Counts every MarketData call by method + arguments; `killAfter` makes later calls throw before they are made. */
function counting(market: MarketData, killAfter = Number.POSITIVE_INFINITY): { market: MarketData; made: string[] } {
  const made: string[] = [];
  const wrapped = Object.fromEntries(
    Object.entries(market).map(([name, fn]) => [
      name,
      async (...args: unknown[]) => {
        if (name === "cachedTradePrices") return (fn as (...a: unknown[]) => unknown)(...args);
        if (made.length >= killAfter) throw new Error("killed: the step died here");
        made.push(`${name}:${JSON.stringify(args)}`);
        return (fn as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as MarketData;
  return { market: wrapped, made };
}

function deps(market: MarketData, extra: Partial<PriceDeps> = {}): PriceDeps {
  return { db: db(), market, log, budgetMs: 120_000, ...extra };
}

function replayMarket(scanId: string, fixtures: string, opts: Partial<Parameters<typeof createCoingeckoMarket>[0]> = {}, inject?: (n: number) => number | undefined) {
  const replay = scanReplayFetch(fixtures, inject);
  const market = createCoingeckoMarket({ apiKey: SENTINEL_KEY, db: db(), scanId, fetch: replay.fetch, logger: log, sleep: async () => {}, now: () => REPLAY_NOW, ...opts });
  return { market, replay };
}

describe.skipIf(!isLocal)("price step (M2-06)", () => {
  let admin: Pool;

  beforeAll(async () => {
    admin = new Pool({ connectionString: baseUrl, max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    const url = new URL(baseUrl);
    url.pathname = `/${TEST_DB}`;
    process.env.DATABASE_URL = url.toString();
    probe = new Pool({ connectionString: url.toString(), max: 2 });
    await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  /** Runs the scan workflow on the Local World against the Helius and CoinGecko replay servers. */
  async function workflowScan(label: string, fixtures: string, env: Record<string, string> = {}) {
    const { address, script } = WALLET_SCRIPTS[label]!;
    const helius = await startReplayServer(script);
    const cg = await startScanReplayServer(fixtures);
    await clearCaches();
    const saved = { ...process.env };
    Object.assign(process.env, { SOLANA_RPC_URL: `${helius.url}?api-key=replay`, COINGECKO_API_KEY: SENTINEL_KEY, COINGECKO_BASE_URL: cg.url, ...env });
    try {
      const id = newScanId();
      await insertScan(db(), { id, wallet: address });
      await workflowJobRunner.start(id);
      return { id, scan: await waitTerminal(id), cg };
    } finally {
      process.env = saved;
      await helius.close();
      await cg.close();
    }
  }

  it("end to end (Workflow, Local World): the M1 production wallet finishes with one assignment per non-spam leg", async () => {
    const { id, scan, cg } = await workflowScan(M1_WALLET.label, M1_WALLET.fixtures);
    expect(scan?.status).toBe("partial");
    expect(scan?.counters.stepCount).toBeLessThanOrEqual(MAX_STEPS_PER_SCAN);
    expectOnlyRecordingMisses(cg.misses);
    const legs = await legCoverage(id);
    expect(legs.legs).toBeGreaterThan(0);
    expect(legs.assigned).toBe(legs.legs);
    expect(legs.unreceipted).toBe(0);
    expect(await assignmentCount(id)).toBe(legs.legs + legs.spam_legs);
    const coverage = scan!.pricingCoverage;
    expect(coverage.legsTotal).toBe(legs.legs + legs.spam_legs);
    const counted = Object.values({ ...coverage.priced, ...coverage.needsReview }).reduce<number>((a, n) => a + (n ?? 0), 0);
    expect(counted).toBe(coverage.legsTotal);
    expect(scan!.counters.cgCalls).toBe(cg.calls.length);
    expect(scan!.counters.legsPriced).toBe(Object.values(coverage.priced ?? {}).reduce<number>((a, n) => a + (n ?? 0), 0));
  });

  it("end to end on a richer wallet: pool trades, candles and token prices; every request answered from the recording", async () => {
    const { id, scan, cg } = await workflowScan(RICH_WALLET.label, RICH_WALLET.fixtures);
    expect(scan?.status).toBe("partial");
    expectOnlyRecordingMisses(cg.misses);
    const legs = await legCoverage(id);
    expect(legs.assigned).toBe(legs.legs);
    expect(legs.unreceipted).toBe(0);
    expect(Object.keys(scan!.pricingCoverage.priced ?? {})).toEqual(expect.arrayContaining(["own_fill", "same_block", "candle"]));
  });

  it("resume: a price step killed mid-way and re-run assigns as a clean run does, and repeats no CoinGecko request", async () => {
    const clean = await readScan(RICH_WALLET.label);
    const a = counting(replayMarket(clean, RICH_WALLET.fixtures).market);
    expect((await runPriceChunk(deps(a.market, { concurrency: 1 }), clean, false)).done).toBe(true);

    const id = await readScan(RICH_WALLET.label);
    const killAt = Math.floor(a.made.length / 2);
    const first = counting(replayMarket(id, RICH_WALLET.fixtures).market, killAt);
    await expect(runPriceChunk(deps(first.market, { concurrency: 1 }), id, false)).rejects.toThrow(/killed/);
    expect(first.made).toHaveLength(killAt);
    const second = counting(replayMarket(id, RICH_WALLET.fixtures).market);
    expect((await runPriceChunk(deps(second.market, { concurrency: 1 }), id, false)).done).toBe(true);

    expect(second.made.filter((call) => first.made.includes(call))).toEqual([]);
    // The resumed step read trade prices the killed one cached: a cached row must price as the live trade does.
    expect((await probe.query<{ n: number }>("SELECT count(*)::int AS n FROM trade_price_cache")).rows[0]!.n).toBeGreaterThan(0);
    // A re-plan needs at most what the clean run asked for (evidence already in can make later needs smaller).
    expect(second.made.every((call) => a.made.includes(call))).toBe(true);
    expect(await assignmentCount(id)).toBe(await assignmentCount(clean));
    const [x, y] = [await getScan(db(), clean), await getScan(db(), id)];
    expect(y?.pricingCoverage).toEqual(x?.pricingCoverage);
    expect(y?.counters.legsPriced).toBe(x?.counters.legsPriced);
  });

  it("budget: with SCAN_MAX_CG_CALLS lowered the scan finishes, and its remaining legs carry needs_review budget", async () => {
    const { id, scan } = await workflowScan(RICH_WALLET.label, RICH_WALLET.fixtures, { SCAN_MAX_CG_CALLS: "10" });
    // The recording step's tokens/multi finds the cap spent too: records list their facts in coverage (M3-01).
    expect(scan?.status).toBe("partial");
    expect(scan?.counters.cgCalls).toBeLessThanOrEqual(10);
    const legs = await legCoverage(id);
    expect(legs.assigned).toBe(legs.legs);
    expect(legs.budget).toBeGreaterThan(0);
    expect(scan?.pricingCoverage.needsReview?.budget).toBe(legs.budget);
  });

  it("breaker: injected 503s park the scan in waiting_for_data; it completes after the breaker closes", async () => {
    const id = await readScan(RICH_WALLET.label);
    let clock = Date.now();
    const breaker = createBreaker({ threshold: 2, cooldownMs: 30_000, now: () => clock });
    // Calls 1 and 2 (the second round's first request and its retry) get 503: the breaker opens.
    const { market, replay } = replayMarket(id, RICH_WALLET.fixtures, { breaker }, (n) => (n === 1 || n === 2 ? 503 : undefined));
    const parked = await runPriceChunk(deps(market, { concurrency: 1 }), id, false);
    expect(parked.done).toBe(false);
    expect(parked.retryAt?.getTime()).toBe(clock + 30_000);
    // What priceStep does with it: park the scan, then sleep until retryAt.
    let scan = (await getScan(db(), id))!;
    scan = (await advanceScan(db(), { id, from: scan.status, fromStepCount: scan.counters.stepCount, to: "waiting_for_data", countStep: false }))!;
    expect(scan.status).toBe("waiting_for_data");

    clock += 30_000;
    // The next price step resumes at the checkpoint (enterStep: waiting_for_data → pricing).
    scan = (await advanceScan(db(), { id, from: "waiting_for_data", fromStepCount: scan.counters.stepCount, to: "pricing", countStep: true }))!;
    expect((await runPriceChunk(deps(market, { concurrency: 1 }), id, false)).done).toBe(true);
    expect(breaker.isOpen()).toBe(false);
    scan = (await advanceScan(db(), { id, from: "pricing", fromStepCount: scan.counters.stepCount, to: "recording", countStep: true }))!;
    scan = (await advanceScan(db(), { id, from: "recording", fromStepCount: scan.counters.stepCount, to: "complete", countStep: false }))!;
    expect(scan.status).toBe("complete");
    expect(replay.misses).toEqual([]);
    const legs = await legCoverage(id);
    expect(legs.assigned).toBe(legs.legs);
    expect(legs.budget).toBe(0);
  });
});
