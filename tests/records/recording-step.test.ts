// M3-01: the recording step's guarantees, over the recorded responses of tests/fixtures/coingecko/records:
// re-running it writes identical rows; a CoinGecko 5xx or timeout on one mint marks only that mint's record_coverage
// and the scan ends `partial` (never `failed`); a failed tokens/multi batch makes no further requests.
// Runs against a LOCAL Postgres (TEST_DATABASE_URL); with VITEST_REQUIRE_DB=1 a missing one fails instead of skipping.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { advanceScan, failScan, getScan, listDeadRecords, type AnyDb } from "@/adapters/db";
import { RECORD_FACTS } from "@/core/records/types";
import { getDb } from "@/db/client";
import { runRecording, type RecordingResult } from "@/workflows/record";
import { scanReplayFetch } from "../helpers/coingecko-scan-replay";
import { resolveLocalDb } from "../helpers/local-db";
import { FIXTURES, log, MINTS, RECORDED_AT, replayMarket, scanWithMints, scratchDb } from "./helpers";

const { url: baseUrl, isLocal } = resolveLocalDb();
// A scratch database, migrations and a replayed recording step: slow on a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });
let admin: Pool;
let probe: Pool;
const db = (): AnyDb => getDb();
const THAD_POOL = "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK";

/** The scan's rows without `created_at` (the only column a re-run may not reproduce). */
async function rowsOf(scanId: string) {
  return (await listDeadRecords(db(), scanId)).map((row) => {
    const rest: Partial<typeof row> = { ...row };
    delete rest.createdAt;
    delete rest.scanId;
    return rest;
  });
}

/** The recorded replay, except chosen requests: a status code, or `"hang"` (never answers; the adapter times out). */
function faultyFetch(fault: (path: string) => number | "hang" | undefined) {
  const replay = scanReplayFetch(FIXTURES);
  const requests: string[] = [];
  const doFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url.pathname);
    const f = fault(url.pathname);
    if (f === "hang") {
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    }
    if (f !== undefined) return new Response(JSON.stringify({ status: { error_code: f, error_message: "injected" } }), { status: f, headers: { "content-type": "application/json" } });
    return replay.fetch(input, init);
  }) as typeof fetch;
  return { fetch: doFetch, requests, misses: replay.misses };
}

async function record(scanId: string, fetch: typeof globalThis.fetch | null, timeoutMs?: number): Promise<RecordingResult> {
  const market = fetch ? replayMarket(db(), scanId, fetch, timeoutMs) : null;
  return runRecording({ db: db(), market, log, now: () => RECORDED_AT, concurrency: 1 }, scanId);
}

/** What `recordStep` does after the records: move the scan to the status the step reported. */
async function finish(scanId: string, result: RecordingResult) {
  const scan = (await getScan(db(), scanId))!;
  return advanceScan(db(), { id: scanId, from: scan.status, fromStepCount: scan.counters.stepCount, to: result.status, countStep: false });
}

describe.skipIf(!isLocal)("recording step (M3-01)", () => {
  let baseline: Awaited<ReturnType<typeof rowsOf>>;

  beforeAll(async () => {
    ({ admin, probe } = await scratchDb("unpriced_recording_step_test", baseUrl));
    const id = await scanWithMints(db(), Object.values(MINTS));
    await record(id, scanReplayFetch(FIXTURES).fetch);
    baseline = await rowsOf(id);
  });
  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  it("re-running the step for the same scan produces identical rows", async () => {
    const id = await scanWithMints(db(), Object.values(MINTS));
    const first = await record(id, scanReplayFetch(FIXTURES).fetch);
    const rowsFirst = await rowsOf(id);
    const second = await record(id, scanReplayFetch(FIXTURES).fetch);
    expect(second).toEqual(first);
    expect(await rowsOf(id)).toEqual(rowsFirst);
    expect(rowsFirst).toHaveLength(5);
    expect(rowsFirst).toEqual(baseline);
    // M3-09: the last-trade price and its source are part of the rows a re-run reproduces (4 dead tokens, 1 live).
    expect(rowsFirst.map((r) => r.lastTradePriceSource ?? "none").sort()).toEqual(["day_close", "none", "trade", "trade", "trade"]);
    expect(rowsFirst.filter((r) => r.lastTradePriceUsd !== null)).toHaveLength(4);
    const { rows } = await probe.query<{ n: number }>("SELECT count(*)::int AS n FROM dead_records WHERE scan_id = $1", [id]);
    expect(rows[0]!.n).toBe(5);
  });

  it("a 5xx and a timeout on one mint mark only that mint's record_coverage; the scan ends partial, never failed", async () => {
    const id = await scanWithMints(db(), Object.values(MINTS));
    const faulty = faultyFetch((path) => (path.endsWith(`/tokens/${MINTS.thad}/pools`) ? 503 : path.endsWith(`/tokens/${MINTS.thad}/info`) ? "hang" : undefined));
    const result = await record(id, faulty.fetch, 200);
    expect(result).toEqual({ mints: 5, dead: 4, failedRequests: 2, status: "partial" });
    expect(faulty.misses).toEqual([]);
    expect(faulty.requests.filter((p) => p.includes(THAD_POOL))).toEqual([]);

    const rows = await rowsOf(id);
    const thad = rows.find((r) => r.mint === MINTS.thad)!;
    expect(thad.recordCoverage).toEqual(["last_trade_usd", "liquidity_series", "pool_status", "top_holder_share", "security_flags", "last_trade_price_usd"]);
    expect([thad.lastTradePriceUsd, thad.lastTradePriceSource]).toEqual([null, null]);
    // The batch facts still stand for it.
    expect(thad.deadRule).toBe("no_trade_30d");
    expect(thad.reserveUsdNow).not.toBeNull();
    // Every other mint's record is exactly the baseline.
    expect(rows.filter((r) => r.mint !== MINTS.thad)).toEqual(baseline.filter((r) => r.mint !== MINTS.thad));

    const scan = await finish(id, result);
    expect(scan?.status).toBe("partial");
    // A finished scan is never moved to failed afterwards.
    expect(await failScan(db(), id, "step_failed")).toBeUndefined();
    expect((await getScan(db(), id))?.status).toBe("partial");
  });

  it("a failed tokens/multi batch costs only its mints: no per-mint request, every fact in coverage, scan partial", async () => {
    const id = await scanWithMints(db(), Object.values(MINTS));
    const faulty = faultyFetch((path) => (path.includes("/tokens/multi/") ? 500 : undefined));
    const result = await record(id, faulty.fetch);
    expect(result).toEqual({ mints: 5, dead: 0, failedRequests: 1, status: "partial" });
    expect(faulty.requests.every((p) => p.includes("/tokens/multi/"))).toBe(true);
    for (const r of await rowsOf(id)) expect(r.recordCoverage).toEqual([...RECORD_FACTS]);
    expect((await finish(id, result))?.status).toBe("partial");
  });

  it("with no CoinGecko key nothing is requested: records list every fact in coverage and the scan completes", async () => {
    const id = await scanWithMints(db(), Object.values(MINTS));
    const result = await record(id, null);
    expect(result).toEqual({ mints: 5, dead: 0, failedRequests: 0, status: "complete" });
    for (const r of await rowsOf(id)) expect([r.recordCoverage, r.receiptIds]).toEqual([[...RECORD_FACTS], []]);
    expect((await finish(id, result))?.status).toBe("complete");
  });

  it("a wallet with no token besides SOL gets no record and no request", async () => {
    const id = await scanWithMints(db(), []);
    const faulty = faultyFetch(() => undefined);
    expect(await record(id, faulty.fetch)).toEqual({ mints: 0, dead: 0, failedRequests: 0, status: "complete" });
    expect(faulty.requests).toEqual([]);
  });
});
