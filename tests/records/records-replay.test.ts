// M3-01: the recording step replayed from real CoinGecko responses (tests/fixtures/coingecko/records, recorded through
// the adapter by scripts/spikes/record-dead-records.ts on 2026-12-07): three dead tokens of the kinds the ticket names,
// THAD (dead since 2024) and WIF (live). The rule is evaluated at the recording time, as it was live.
// Runs against a LOCAL Postgres (TEST_DATABASE_URL); with VITEST_REQUIRE_DB=1 a missing one fails instead of skipping.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listDeadRecords, type AnyDb } from "@/adapters/db";
import { RECORD_FACTS } from "@/core/records/types";
import { getDb } from "@/db/client";
import type { DeadRecordRow } from "@/db/schema";
import { runRecording, type RecordingResult } from "@/workflows/record";
import { scanReplayFetch, type ScanReplay } from "../helpers/coingecko-scan-replay";
import { resolveLocalDb } from "../helpers/local-db";
import { FIXTURES, log, MINTS, RECORDED_AT, replayMarket, scanWithMints, scratchDb, SENTINEL_KEY } from "./helpers";

const { url: baseUrl, isLocal } = resolveLocalDb();
// A scratch database, migrations and a replayed recording step: slow on a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });
let admin: Pool;
let probe: Pool;
const db = (): AnyDb => getDb();

describe.skipIf(!isLocal)("dead-market records from recorded CoinGecko responses (M3-01)", () => {
  let rows: Map<string, DeadRecordRow>;
  let result: RecordingResult;
  let replay: ScanReplay;

  beforeAll(async () => {
    ({ admin, probe } = await scratchDb("unpriced_records_replay_test", baseUrl));
    const id = await scanWithMints(db(), Object.values(MINTS));
    replay = scanReplayFetch(FIXTURES);
    result = await runRecording({ db: db(), market: replayMarket(db(), id, replay.fetch), log, now: () => RECORDED_AT, concurrency: 1 }, id);
    rows = new Map((await listDeadRecords(db(), id)).map((r) => [r.mint, r]));
  });
  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  const row = (mint: string): DeadRecordRow => rows.get(mint)!;

  it("writes one record per token (SOL and spam left out), every request answered by a recording", () => {
    expect([...rows.keys()].sort()).toEqual(Object.values(MINTS).sort());
    expect(result).toEqual({ mints: 5, dead: 4, failedRequests: 0, status: "complete" });
    expect(replay.misses).toEqual([]);
    // tokens/multi once for all 5 mints; per dead mint: pools, info, day OHLCV, trades/range (last trade on or after
    // 2026-05-01), pool() for its own bonding curve. The live token gets no per-mint request.
    expect(replay.calls.filter((c) => c.includes("/tokens/multi/"))).toHaveLength(1);
    expect(replay.calls.filter((c) => c.includes(MINTS.wif) && !c.includes("/tokens/multi/"))).toEqual([]);
    expect(replay.calls).toHaveLength(17);
  });

  it("never-graduated pump.fun bonding-curve token: no trade for 30 days (last 2026-10-06)", () => {
    const r = row(MINTS.dinger);
    expect(r.deadRule).toBe("no_trade_30d");
    expect(r.lastTradeAt?.toISOString()).toBe("2026-10-06T14:21:13.000Z");
    expect(r.poolStatus).toEqual([expect.objectContaining({ pool: "4iJBde3Yi7QW8moNYwDGnkq9hAdDHK4E8GVysBE5kvJq", dex: "pump-fun", status: "bonding_curve", graduated: false })]);
    expect(r.reserveUsdNow).toBe("2689.97217800157289833736649325");
    expect(r.liquiditySeries.map((p) => p.day)).toEqual(["2025-10-31", expect.any(String), expect.any(String), expect.any(String), "2026-10-06"]);
    expect(r.lastTradeUsd).toMatch(/^0\.0171238176/);
    expect(r.securityFlags).toEqual({ mintAuthority: "no", freezeAuthority: "no", isHoneypot: null });
    // CoinGecko returned no holder distribution for it.
    expect(r.topHolderShare).toBeNull();
    expect(r.recordCoverage).toEqual(["top_holder_share"]);
  });

  it("graduated-then-dead pump.fun token (now only on PumpSwap): reserve below $100", () => {
    const r = row(MINTS.gaza);
    expect(r.deadRule).toBe("reserve_below_100");
    expect(r.reserveUsdNow).toBe("0.000000306205682224");
    expect(r.lastTradeAt?.toISOString()).toBe("2026-11-30T12:54:55.000Z");
    expect(r.poolStatus).toEqual([expect.objectContaining({ pool: "7U3D3A9m5iN8sSDkmPZFbicL3MqhB9aRXZA12HW8J2Y8", dex: "pumpswap", status: "active", graduated: null })]);
    expect(r.liquiditySeries[0]).toEqual({ day: "2025-09-16", reserveUsd: null, volumeUsd: "13803.224033752605" });
    expect(r.topHolderShare).toBe("99.9907");
    // CoinGecko reported no authority or honeypot flag for it.
    expect(r.recordCoverage).toEqual(["security_flags"]);
  });

  it("below-$100-reserve token that traded 15 days before: reserve rule, not the 30-day rule", () => {
    const r = row(MINTS.solc);
    expect(r.deadRule).toBe("reserve_below_100");
    expect(r.reserveUsdNow).toBe("7.8337812641740569201497434265");
    expect(r.lastTradeAt?.toISOString()).toBe("2026-11-22T13:25:02.000Z");
    expect(r.poolStatus).toEqual([expect.objectContaining({ dex: "raydium", status: "active", graduated: null })]);
    expect(r.topHolderShare).toBe("37.8447");
    expect(r.recordCoverage).toEqual([]);
  });

  it("THAD, dead since 2024: inactive pool, last trade before CoinGecko's trades floor so its size is a coverage gap", () => {
    const r = row(MINTS.thad);
    expect(r.deadRule).toBe("no_trade_30d");
    expect(r.lastTradeAt?.toISOString()).toBe("2024-04-22T05:52:30.000Z");
    expect(r.poolStatus).toEqual([expect.objectContaining({ pool: "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK", status: "inactive" })]);
    expect(r.liquiditySeries).toHaveLength(17);
    expect(r.liquiditySeries.at(-1)).toEqual({ day: "2024-04-22", reserveUsd: null, volumeUsd: "0.060796" });
    expect(r.recordCoverage).toEqual(["last_trade_usd"]);
  });

  it("the live token is not dead: its record states the tokens/multi facts, the rest is coverage", () => {
    const r = row(MINTS.wif);
    expect(r.deadRule).toBeNull();
    expect(r.lastTradeAt?.toISOString()).toBe("2026-12-07T08:52:15.000Z");
    expect(Number(r.reserveUsdNow)).toBeGreaterThan(1_000_000);
    expect(Object.keys(r.factReceipts).sort()).toEqual(["dead_rule", "last_trade_at", "reserve_usd_now"]);
    expect(r.recordCoverage).toEqual(["last_trade_usd", "liquidity_series", "pool_status", "top_holder_share", "security_flags", "last_trade_price_usd"]);
    expect([r.lastTradePriceUsd, r.lastTradePriceSource]).toEqual([null, null]);
  });

  it("M3-09: every dead token has its last-trade price with a receipt: the trade's own price, or the day close before May 2026", async () => {
    const dead = [...rows.values()].filter((r) => r.deadRule !== null);
    expect(dead).toHaveLength(4);
    for (const r of dead) {
      expect(r.lastTradePriceUsd, r.mint).toMatch(/^\d+(\.\d+)?$/);
      expect(r.factReceipts.last_trade_price_usd, r.mint).toHaveLength(1);
      expect(r.recordCoverage).not.toContain("last_trade_price_usd");
    }
    // Last trades on or after 2026-05-01: the trades/range response that also gives the trade size.
    for (const m of [MINTS.dinger, MINTS.gaza, MINTS.solc]) {
      expect(row(m).lastTradePriceSource, m).toBe("trade");
      expect(row(m).factReceipts.last_trade_price_usd).toEqual(row(m).factReceipts.last_trade_usd);
    }
    // THAD (2024): the close of 22 Apr 2024 from the day candles requested with token=<THAD mint>.
    expect([row(MINTS.thad).lastTradePriceSource, row(MINTS.thad).lastTradePriceUsd]).toEqual(["day_close", "0.000000013311008579422799"]);
    const [thadReceipt] = row(MINTS.thad).factReceipts.last_trade_price_usd!;
    expect(row(MINTS.thad).factReceipts.liquidity_series).toEqual([thadReceipt]);
    const { rows: rc } = await probe.query<{ endpoint: string; params: Record<string, unknown> }>("SELECT endpoint, params FROM receipts WHERE id = $1", [thadReceipt]);
    expect(rc[0]!.endpoint).toBe("/onchain/networks/solana/pools/HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK/ohlcv/day");
    expect(rc[0]!.params).toMatchObject({ token: MINTS.thad });
  });

  it("every fact has a receipt id unless it is listed in record_coverage", () => {
    for (const r of rows.values()) {
      for (const fact of RECORD_FACTS) {
        const receipts = r.factReceipts[fact] ?? [];
        expect(receipts.length > 0 || r.recordCoverage.includes(fact), `${r.mint} ${fact}`).toBe(true);
        expect(receipts.length > 0 && r.recordCoverage.includes(fact), `${r.mint} ${fact} both`).toBe(false);
      }
      expect(r.receiptIds).toEqual([...new Set(Object.values(r.factReceipts).flat())].sort((a, b) => a - b));
    }
  });

  it("every receipt exists, names its endpoint and never holds the key", async () => {
    const ids = [...new Set([...rows.values()].flatMap((r) => r.receiptIds))];
    const { rows: receipts } = await probe.query<{ id: number; endpoint: string; params: unknown; response_sha256: string }>(
      "SELECT id::int, endpoint, params, response_sha256 FROM receipts WHERE id = ANY($1::bigint[])",
      [ids],
    );
    expect(receipts).toHaveLength(ids.length);
    for (const rc of receipts) {
      expect(rc.endpoint).toMatch(/^\/onchain\/networks\/solana\//);
      expect(rc.response_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(rc)).not.toContain(SENTINEL_KEY);
    }
    const endpoints = receipts.map((r) => r.endpoint);
    for (const family of ["/tokens/multi/", "/pools", "/ohlcv/day", "/info"]) expect(endpoints.some((e) => e.includes(family)), family).toBe(true);
  });
});
