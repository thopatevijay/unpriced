// M4-05 scan budget, against a local Postgres through the real /api/scans handlers. The job runner is a spy, so
// "starts no workflow run" is counted, not inferred.
//   AC 2: scan N+1 of the day returns 503 daily_cap; a wallet with a cached scan is still served (and the demo wallet
//         is never capped).
//   AC 3: a second POST for the same wallet within 24 h returns the same id and starts no run.
//   AC 5: the demo scan survives a retention run (M4-04's rule: delete scans past `expires_at`).
//   Plus: the daily cron's demo warm-up, and `counters.cgCacheHits` on a cached OHLCV answer.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { getScan, insertScan } from "@/adapters/db";
import { createLogger } from "@/adapters/logging/logger";
import { createScanHandlers, type ScanApiDeps } from "@/app/api/scans/handlers";
import { warmDemoScan } from "@/app/api/scans/warm-demo";
import { apiErrorSchema, createScanResponseSchema } from "@/core/scans/api-schemas";
import { DEMO_WALLET, RETENTION_EXEMPT_EXPIRES_AT } from "@/core/scans/demo";
import { newScanId } from "@/core/scans/ids";
import type { JobRunner } from "@/core/scans/job-runner";
import { getDb } from "@/db/client";
import { fixture, replay } from "../helpers/coingecko-replay";
import { freshDb, isLocal, type BudgetDb } from "./db";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function randomWallet(): string {
  let n = BigInt(`0x${randomBytes(32).toString("hex")}`);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  return out.padStart(43, "1");
}

let ipSeq = 0;
const freshIp = () => `198.51.100.${++ipSeq}`;
const log = createLogger({ level: "silent" });
const started: string[] = [];
const runner: JobRunner = { start: async (id) => (started.push(id), { runId: `run-${id}` }) };

let cap = 1_000;
let clock = () => new Date();
const deps: ScanApiDeps = {
  db: () => getDb(),
  jobRunner: async () => runner,
  checkBot: async () => "human",
  logger: log,
  dailyCap: () => cap,
  now: () => clock(),
};
const api = createScanHandlers(deps);

async function post(wallet: string): Promise<{ status: number; body: unknown }> {
  const res = await api.create(
    new Request("http://localhost/api/scans", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": freshIp() },
      body: JSON.stringify({ wallet }),
    }),
  );
  return { status: res.status, body: await res.json() };
}

const idOf = (r: { body: unknown }) => createScanResponseSchema.parse(r.body).id;

describe.skipIf(!isLocal)("scan budget (M4-05)", () => {
  let t: BudgetDb;

  beforeAll(async () => {
    t = await freshDb("unpriced_budget_scan_test");
  });
  afterAll(async () => t?.close());
  beforeEach(() => {
    started.length = 0;
    cap = 1_000;
    clock = () => new Date();
  });

  /** Marks a scan finished (as the workflow would), so the 24 h cache can serve it. */
  const finish = (id: string, status = "complete") => t.probe.query("UPDATE scans SET status = $2 WHERE id = $1", [id, status]);

  it("AC 3: a second POST within 24 h returns the same id and starts no workflow run; after 24 h it re-scans", async () => {
    const wallet = randomWallet();
    const first = await post(wallet);
    expect(first.status).toBe(202);
    await finish(idOf(first), "partial");
    // Another UTC day (the same-day dedupe key no longer matches), still inside 24 h of the scan.
    clock = () => new Date(Date.now() + 20 * 3_600_000);
    const again = await post(wallet);
    expect(again.status).toBe(200);
    expect(idOf(again)).toBe(idOf(first));
    expect(started).toEqual([idOf(first)]);
    // 25 h later the cache no longer serves it: a new scan starts.
    clock = () => new Date(Date.now() + 25 * 3_600_000);
    const later = await post(wallet);
    expect(later.status).toBe(202);
    expect(idOf(later)).not.toBe(idOf(first));
    expect(started).toHaveLength(2);
  });

  it("a failed scan is never served from the cache", async () => {
    const wallet = randomWallet();
    const first = await post(wallet);
    await t.probe.query("UPDATE scans SET status = 'failed', dedupe_key = NULL WHERE id = $1", [idOf(first)]);
    const retry = await post(wallet);
    expect(retry.status).toBe(202);
    expect(idOf(retry)).not.toBe(idOf(first));
  });

  it("AC 2: scan N+1 of the day returns 503 daily_cap; a cached wallet and the demo wallet are still served", async () => {
    const day = new Date(Date.now() + 3 * 86_400_000);
    const cachedWallet = randomWallet();
    // A finished scan of `cachedWallet` from 2 h before `day` (the previous UTC day may differ: it is the 24 h cache).
    const cachedId = newScanId();
    await insertScan(getDb(), { id: cachedId, wallet: cachedWallet, status: "complete" });
    await t.probe.query("UPDATE scans SET created_at = $2 WHERE id = $1", [cachedId, new Date(day.getTime() - 2 * 3_600_000)]);

    clock = () => day;
    cap = 2;
    expect((await post(randomWallet())).status).toBe(202);
    expect((await post(randomWallet())).status).toBe(202);
    const over = await post(randomWallet());
    expect(over.status).toBe(503);
    const err = apiErrorSchema.parse(over.body);
    expect(err.code).toBe("daily_cap");
    expect(err.message).toMatch(/Busy today, try again tomorrow/);
    expect(started).toHaveLength(2);

    const cached = await post(cachedWallet);
    expect(cached.status).toBe(200);
    expect(idOf(cached)).toBe(cachedId);

    await t.probe.query("UPDATE scans SET dedupe_key = NULL, status = 'complete', created_at = now() - interval '30 days' WHERE wallet = $1", [DEMO_WALLET]);
    const demo = await post(DEMO_WALLET);
    expect(demo.status).toBe(202);
    expect(started).toHaveLength(3);
    const { rows } = await t.probe.query("SELECT tokens FROM rate_buckets WHERE key = $1", [`scans:day:${day.toISOString().slice(0, 10)}`]);
    expect(Number(rows[0].tokens)).toBe(2);
  });

  it("AC 5: the demo scan survives a retention run; an ordinary scan of the same age does not", async () => {
    await t.probe.query("DELETE FROM scans WHERE wallet = $1", [DEMO_WALLET]);
    const demo = idOf(await post(DEMO_WALLET));
    const plain = idOf(await post(randomWallet()));
    const row = await getScan(getDb(), demo);
    expect(row?.expiresAt.toISOString()).toBe(RETENTION_EXEMPT_EXPIRES_AT.toISOString());
    const { rows: flags } = await t.probe.query("SELECT id, retention_exempt FROM scans WHERE id = ANY($1)", [[demo, plain]]);
    expect(Object.fromEntries(flags.map((r) => [r.id, r.retention_exempt]))).toEqual({ [demo]: true, [plain]: false });
    // M4-04's retention rule (delete scans past expires_at, children cascade), run as if 31 days from now.
    await t.probe.query("DELETE FROM scans WHERE expires_at <= now() + interval '31 days'");
    expect(await getScan(getDb(), demo)).toBeDefined();
    expect(await getScan(getDb(), plain)).toBeUndefined();
  });

  it("the daily cron warms the demo scan only when no finished one is under 12 h old", async () => {
    await t.probe.query("DELETE FROM scans WHERE wallet = $1", [DEMO_WALLET]);
    const warm = () => warmDemoScan({ db: () => getDb(), jobRunner: async () => runner, logger: log, now: () => new Date() });
    const first = await warm();
    expect(first.action).toBe("started");
    expect(await warm()).toEqual({ action: "existing", scanId: first.scanId });
    await finish(first.scanId);
    expect(await warm()).toEqual({ action: "fresh", scanId: first.scanId });
    expect(started).toEqual([first.scanId]);
    expect((await getScan(getDb(), first.scanId))?.expiresAt.getUTCFullYear()).toBe(9999);
  });

  it("AC 4: after warming, a demo-wallet POST is served from the 24 h cache: same id, no new run, 0 CoinGecko calls", async () => {
    await t.probe.query("DELETE FROM scans WHERE wallet = $1", [DEMO_WALLET]);
    const warmed = await warmDemoScan({ db: () => getDb(), jobRunner: async () => runner, logger: log, now: () => new Date() });
    expect(warmed.action).toBe("started");
    // The warm scan finished with the calls it made (as the workflow would record them).
    await t.probe.query("UPDATE scans SET status = 'partial', cg_calls = 33 WHERE id = $1", [warmed.scanId]);
    // The next UTC day, still inside 24 h: the same-day dedupe no longer matches, the scan cache does.
    clock = () => new Date(Date.now() + 20 * 3_600_000);
    const day = clock().toISOString().slice(0, 10);
    const capCount = async () => Number((await t.probe.query("SELECT tokens FROM rate_buckets WHERE key = $1", [`scans:day:${day}`])).rows[0]?.tokens ?? 0);
    const capBefore = await capCount();
    const res = await post(DEMO_WALLET);
    expect(res.status).toBe(200);
    expect(idOf(res)).toBe(warmed.scanId);
    expect(started).toEqual([warmed.scanId]);
    const { rows } = await t.probe.query("SELECT count(*)::int AS n FROM scans WHERE wallet = $1", [DEMO_WALLET]);
    expect(rows[0].n).toBe(1);
    expect((await getScan(getDb(), warmed.scanId))?.counters.cgCalls).toBe(33);
    expect(await capCount()).toBe(capBefore);
  });

  it("counters.cgCacheHits counts an OHLCV answer served from the cache; cgCalls counts only the live call", async () => {
    const id = newScanId();
    await insertScan(getDb(), { id, wallet: randomWallet(), status: "pricing" });
    const r = replay(fixture("pool-ohlcv/dead-pool-second.json"));
    const market = createCoingeckoMarket({ apiKey: "CG-budget-sentinel", baseUrl: "https://pro-api.coingecko.com/api/v3", db: getDb(), scanId: id, fetch: r.fetch, breaker: createBreaker(), logger: log, sleep: async () => {} });
    const pool = "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK";
    await market.poolOhlcv(pool, "second", 1, new Date(1713765600_000), 1000);
    await market.poolOhlcv(pool, "second", 1, new Date(1713765600_000), 1000);
    expect(r.requests).toHaveLength(1);
    const scan = await getScan(getDb(), id);
    expect(scan?.counters).toMatchObject({ cgCalls: 1, cgCacheHits: 1 });
  });
});
