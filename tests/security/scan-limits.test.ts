// M4-04 limit tests (docs/security.md, "Denial of service" and "Spoofing" rows): the per-IP scan bucket (6th scan
// from one IP in an hour → 429), BotID on POST /api/scans (a bot verdict → 403), the per-scan CoinGecko call cap
// (`SCAN_MAX_CG_CALLS`: the legs left unpriced become needs_review "budget") and the transaction cap
// (`SCAN_MAX_TRANSACTIONS`). Real route handlers over a LOCAL Postgres in its own database; Helius and CoinGecko are
// recorded responses (no network, no key). The job runner is a recorder: these tests are about the gate, not the run.
import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkBot } from "@/adapters/botid/check";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { getScan, insertScan, type AnyDb } from "@/adapters/db";
import { createHeliusClient } from "@/adapters/helius/client";
import { createLogger } from "@/adapters/logging/logger";
import { createScanHandlers, type ScanApiDeps } from "@/app/api/scans/handlers";
import { newScanId } from "@/core/scans/ids";
import { SCANS_PER_IP_PER_HOUR } from "@/core/scans/limits";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { runPriceChunk } from "@/workflows/price";
import { runReadChunk } from "@/workflows/read-history";
import { scanReplayFetch } from "../helpers/coingecko-scan-replay";
import { replayFetch, WALLET_SCRIPTS } from "../helpers/helius-replay";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
/** Scratch database base name: each run gets its own `unpriced_m404_limits_<time>_<hex>` (createScratch). */
const TEST_DB = "unpriced_m404_limits";
const log = createLogger({ level: "silent" });
const db = (): AnyDb => getDb();
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const RICH_WALLET = { label: "pumpfun-trader", fixtures: "price-scan-3v1tqulu" } as const;
/** The recorded trades are of 2026-12-04/05; pinned later so every request plays back as recorded. */
const REPLAY_NOW = new Date("2026-12-10T00:00:00Z");

/** A random valid Solana address (base58 of 32 random bytes, no leading zero byte). */
function randomWallet(): string {
  let n = BigInt(`0x${randomBytes(32).toString("hex")}`);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  return out;
}

const started: string[] = [];
function handlers(verdict: () => Promise<"human" | "bot">) {
  const deps: ScanApiDeps = {
    db,
    jobRunner: async () => ({ start: async (id: string) => (started.push(id), { runId: `run-${id}` }) }),
    checkBot: verdict,
    logger: log,
    dailyCap: () => 1_000,
    now: () => new Date(),
  };
  return createScanHandlers(deps);
}

const post = (api: ReturnType<typeof handlers>, ip: string) =>
  api.create(
    new Request("http://localhost/api/scans", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `${ip}, 10.0.0.1` },
      body: JSON.stringify({ wallet: randomWallet() }),
    }),
  );

async function readScan(label: string, maxTransactions: number): Promise<string> {
  const { address, script } = WALLET_SCRIPTS[label]!;
  const id = newScanId();
  await insertScan(db(), { id, wallet: address, status: "pricing" });
  const client = createHeliusClient({ rpcUrl: "https://mainnet.helius-rpc.com/?api-key=replay", fetch: replayFetch(script).fetch });
  while (!(await runReadChunk({ db: db(), client, log, maxTransactions }, id, false)).done);
  return id;
}

describe.skipIf(!isLocal)("scan limits (M4-04)", () => {
  let admin: Pool;
  let probe: Pool;

  beforeAll(async () => {
    const scratch = await createScratch(baseUrl, TEST_DB);
    admin = scratch.admin;
    const url = scratch.url;
    process.env.DATABASE_URL = url;
    probe = new Pool({ connectionString: url, max: 2 });
    await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    delete process.env.BOTID_DEV_BYPASS;
    await probe?.end();
    await admin?.end();
  });

  it(`per-IP bucket: ${SCANS_PER_IP_PER_HOUR} scans from one IP are accepted, the 6th gets 429 with Retry-After`, async () => {
    const api = handlers(async () => "human");
    const ip = "198.51.100.7";
    for (let i = 0; i < SCANS_PER_IP_PER_HOUR; i++) expect((await post(api, ip)).status).toBe(202);
    const sixth = await post(api, ip);
    expect(sixth.status).toBe(429);
    expect(await sixth.json()).toMatchObject({ code: "rate_limited" });
    expect(Number(sixth.headers.get("retry-after"))).toBeGreaterThan(0);
    // Another IP is unaffected; raw IPs are never stored (only a SHA-256 of the IP keys the bucket).
    expect((await post(api, "198.51.100.8")).status).toBe(202);
    const keys = (await probe.query<{ key: string }>("SELECT key FROM rate_buckets WHERE key LIKE 'ip:%'")).rows.map((r) => r.key);
    expect(keys.every((k) => /^ip:[0-9a-f]{64}$/.test(k))).toBe(true);
  });

  it("BotID: a bot verdict (BOTID_DEV_BYPASS=BAD-BOT) gets 403 before any limit or insert; HUMAN passes", async () => {
    const before = (await probe.query<{ n: number }>("SELECT count(*)::int AS n FROM scans")).rows[0]!.n;
    process.env.BOTID_DEV_BYPASS = "BAD-BOT";
    const res = await post(handlers(() => checkBot()), "198.51.100.20");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "bot" });
    expect((await probe.query<{ n: number }>("SELECT count(*)::int AS n FROM scans")).rows[0]!.n).toBe(before);
    process.env.BOTID_DEV_BYPASS = "HUMAN";
    expect((await post(handlers(() => checkBot()), "198.51.100.21")).status).toBe(202);
  });

  it("SCAN_MAX_CG_CALLS: an over-cap scan makes no call past the cap; its remaining legs are needs_review budget", async () => {
    const id = await readScan(RICH_WALLET.label, 20_000);
    const CAP = 10;
    const replay = scanReplayFetch(RICH_WALLET.fixtures);
    const market = createCoingeckoMarket({
      apiKey: `m404-${randomBytes(8).toString("hex")}`,
      db: db(),
      scanId: id,
      maxCallsPerScan: CAP,
      fetch: replay.fetch,
      logger: log,
      sleep: async () => {},
      now: () => REPLAY_NOW,
    });
    for (let i = 0; i < 5 && !(await runPriceChunk({ db: db(), market, log, budgetMs: 120_000 }, id, true)).done; i++);
    const scan = await getScan(db(), id);
    expect(scan?.counters.cgCalls).toBeLessThanOrEqual(CAP);
    const { rows } = await probe.query<{ legs: number; assigned: number; budget: number }>(
      `SELECT count(*)::int AS legs, count(pa.leg_id)::int AS assigned,
              count(*) FILTER (WHERE pa.tier = 'needs_review' AND pa.reason = 'budget')::int AS budget
       FROM legs l JOIN events e ON e.id = l.event_id LEFT JOIN price_assignments pa ON pa.leg_id = l.id
       WHERE e.scan_id = $1 AND e.kind <> 'spam'`,
      [id],
    );
    expect(rows[0]!.assigned).toBe(rows[0]!.legs);
    expect(rows[0]!.budget).toBeGreaterThan(0);
    expect(scan?.pricingCoverage.needsReview?.budget).toBe(rows[0]!.budget);
  });

  it("SCAN_MAX_TRANSACTIONS: a wallet over the cap stores exactly the cap and records truncated(tx_cap)", async () => {
    const id = await readScan(RICH_WALLET.label, 30);
    const { rows } = await probe.query<{ n: number }>("SELECT count(DISTINCT signature)::int AS n FROM events WHERE scan_id = $1", [id]);
    expect(rows[0]!.n).toBeLessThanOrEqual(30);
    const scan = await getScan(db(), id);
    expect(scan).toMatchObject({ historyCoverage: "truncated", historyCoverageReason: "tx_cap" });
    expect(scan?.counters).toMatchObject({ txTotal: 30, txRead: 30 });
  });
});
