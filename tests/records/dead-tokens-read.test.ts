// M3-02: the dead-token read model against the rows M3-01's recording step writes from the recorded CoinGecko responses.
// Runs against a LOCAL Postgres (TEST_DATABASE_URL); with VITEST_REQUIRE_DB=1 a missing one fails instead of skipping.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadDeadRecord, loadDeadTokens, upsertEvents, upsertLegs, type AnyDb } from "@/adapters/db";
import { getDb } from "@/db/client";
import { runRecording } from "@/workflows/record";
import { scanReplayFetch } from "../helpers/coingecko-scan-replay";
import { resolveLocalDb } from "../helpers/local-db";
import { FIXTURES, log, MINTS, RECORDED_AT, replayMarket, scanWithMints, scratchDb } from "./helpers";

const { url: baseUrl, isLocal } = resolveLocalDb();
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });
let admin: Pool;
let probe: Pool;
const db = (): AnyDb => getDb();

describe.skipIf(!isLocal)("dead-token read model (M3-02)", () => {
  let scanId: string;

  beforeAll(async () => {
    ({ admin, probe } = await scratchDb("unpriced_m302_read_test", baseUrl));
    scanId = await scanWithMints(db(), Object.values(MINTS));
    // SOLC: 5 more in before its last trade (2026-11-22 13:25:02), 2 out before it, 100 in after it (not counted).
    const moves: [string, Date, "in" | "out", string][] = [
      ["m302-a", new Date("2026-11-01T00:00:00Z"), "in", "5"],
      ["m302-b", new Date("2026-11-22T13:25:02Z"), "out", "2"],
      ["m302-c", new Date("2026-11-23T00:00:00Z"), "in", "100"],
    ];
    for (const [signature, blockTime, direction, rawAmount] of moves) {
      const [ev] = await upsertEvents(db(), scanId, [{ signature, ixIndex: 0, slot: 2, blockTime, kind: direction === "in" ? "transfer_in" : "transfer_out", notes: null }]);
      await upsertLegs(db(), ev!.id, [{ n: 0, mint: MINTS.solc, rawAmount, decimals: 0, direction, uiMultiplier: null, role: "trade" }]);
    }
    const replay = scanReplayFetch(FIXTURES);
    await runRecording({ db: db(), market: replayMarket(db(), scanId, replay.fetch), log, now: () => RECORDED_AT, concurrency: 1 }, scanId);
  });
  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  it("lists only the tokens whose rule fired, oldest last trade first, with the amount held at the last trade", async () => {
    const list = (await loadDeadTokens(db(), scanId))!;
    expect(list.records.map((r) => r.mint)).toEqual([MINTS.thad, MINTS.dinger, MINTS.solc, MINTS.gaza]);
    expect(list.held.get(MINTS.solc)).toEqual({ raw: "4", decimals: 0 });
    expect(list.held.get(MINTS.thad)).toEqual({ raw: "1", decimals: 0 });
    expect(list.held.has(MINTS.wif)).toBe(false);
  });

  it("loads one record with the receipts behind its facts; a live or unknown token has no record", async () => {
    const got = (await loadDeadRecord(db(), scanId, MINTS.solc))!;
    expect(got.found?.record.deadRule).toBe("reserve_below_100");
    expect(got.found?.receipts.map((r) => r.id)).toEqual(got.found?.record.receiptIds);
    expect(got.found?.held).toEqual({ raw: "4", decimals: 0 });
    expect((await loadDeadRecord(db(), scanId, MINTS.wif))?.found).toBeUndefined();
    expect((await loadDeadRecord(db(), scanId, "Unknown1111111111111111111111111111111111111"))?.found).toBeUndefined();
    expect(await loadDeadRecord(db(), "no-such-scan", MINTS.solc)).toBeUndefined();
  });

  it("M3-09: value at last trade = held × the stored last-trade price × the hourly rate at the last trade; no rate within 2 h is an FX gap", async () => {
    // SOLC's last trade is 13:25:02: the 13:00 INR hour applies. THAD (2024) gets only a rate 3 h before its last trade.
    await probe.query(
      `INSERT INTO fx_hourly (fiat, hour, usd_to_fiat, source_path, source_params) VALUES
       ('inr', '2026-11-22T13:00:00Z', '84.5', '/coins/solana/market_chart/range', '{}'),
       ('inr', '2024-04-22T02:00:00Z', '83.4', '/coins/solana/market_chart/range', '{}')`,
    );
    const solcPrice = (await loadDeadRecord(db(), scanId, MINTS.solc))!.found!.record.lastTradePriceUsd!;
    const usd = (await loadDeadTokens(db(), scanId))!;
    expect(usd.values.get(MINTS.solc)).toMatchObject({ fiat: "usd", fx: "ok" });
    expect(usd.values.get(MINTS.solc)!.usd).toBe(usd.values.get(MINTS.solc)!.value);
    const inr = (await loadDeadTokens(db(), scanId, "inr"))!;
    const solc = inr.values.get(MINTS.solc)!;
    expect(solc).toMatchObject({ fiat: "inr", fx: "ok", rateHour: new Date("2026-11-22T13:00:00Z") });
    // 4 tokens (decimals 0) × the price × 84.5, exact.
    expect(Number(solc.usd)).toBeCloseTo(4 * Number(solcPrice), 15);
    expect(Number(solc.value)).toBeCloseTo(4 * Number(solcPrice) * 84.5, 12);
    expect(inr.values.get(MINTS.thad)).toMatchObject({ fx: "fx_gap", value: null });
    expect(inr.values.get(MINTS.thad)!.usd).not.toBeNull();
    // The record page reads the same value.
    expect((await loadDeadRecord(db(), scanId, MINTS.solc, "inr"))!.found!.value).toEqual(solc);
  });
});
