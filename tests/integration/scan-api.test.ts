// M1-02 scan API end to end: route handlers → Postgres (docker) → Vercel Workflow (Local World, in-process
// through @workflow/vitest) → the scan reaches `complete`. Runs when TEST_DATABASE_URL or
// DATABASE_URL_UNPOOLED points at a LOCAL Postgres (CI sets TEST_DATABASE_URL); skips otherwise.
// It works in its own database (`unpriced_scan_api_test`, recreated per run) so its rate buckets and
// daily counters never mix with other tests, and it refuses any non-local host.
import { randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkBot } from "@/adapters/botid/check";
import { createLogger } from "@/adapters/logging/logger";
import { workflowJobRunner } from "@/adapters/workflow/job-runner";
import { createScanHandlers, type ScanApiDeps } from "@/app/api/scans/handlers";
import { apiErrorSchema, createScanResponseSchema, scanStatusResponseSchema } from "@/core/scans/api-schemas";
import { newScanId } from "@/core/scans/ids";
import { MAX_STEPS_PER_SCAN } from "@/core/scans/limits";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { startReplayServer } from "../helpers/helius-replay";

const baseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL_UNPOOLED ?? "";
const isLocal = (() => {
  try {
    return ["localhost", "127.0.0.1", "::1"].includes(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
})();
const TEST_DB = "unpriced_scan_api_test";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A random valid Solana address (base58 of 32 random bytes). */
function randomWallet(): string {
  const bytes = randomBytes(32);
  let n = BigInt(`0x${bytes.toString("hex")}`);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

let ipSeq = 0;
/** A fresh documentation-range IP per test, so per-IP buckets don't leak between tests. */
const freshIp = () => `203.0.113.${++ipSeq}`;

const logLines: string[] = [];
const logSink = new Writable({
  write(chunk: Buffer, _enc, done) {
    logLines.push(chunk.toString());
    done();
  },
});

let dailyCap = 1_000;
let now = () => new Date();
const deps: ScanApiDeps = {
  db: () => getDb(),
  jobRunner: async () => workflowJobRunner,
  checkBot: () => checkBot(),
  logger: createLogger({ level: "info", destination: logSink }),
  dailyCap: () => dailyCap,
  now: () => now(),
};
const api = createScanHandlers(deps);

function post(body: unknown, ip: string): Promise<Response> {
  return api.create(
    new Request("http://localhost/api/scans", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `${ip}, 10.0.0.1` },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function waitForStatus(id: string, done: (s: string) => boolean, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await api.get(id);
    const body = scanStatusResponseSchema.parse(await res.json());
    if (done(body.status) || Date.now() > deadline) return body;
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe.skipIf(!isLocal)("scan API + workflow (M1-02)", () => {
  let admin: Pool;
  let probe: Pool;
  let helius: Awaited<ReturnType<typeof startReplayServer>> | undefined;

  beforeAll(async () => {
    // The read step (M1-03) calls Helius: these random wallets have no history, so every gTFA call is
    // answered with a recorded empty terminal page.
    helius = await startReplayServer({ signatures: [], full: [], terminal: "pumpfun-trader/signatures-last.json" });
    process.env.SOLANA_RPC_URL = helius.url;
    admin = new Pool({ connectionString: baseUrl, max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    const url = new URL(baseUrl);
    url.pathname = `/${TEST_DB}`;
    // The route handlers and the Workflow steps both reach Postgres through getDb(), which reads this.
    process.env.DATABASE_URL = url.toString();
    probe = new Pool({ connectionString: url.toString(), max: 2 });
    await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
    // Test-only audit trail of every status change, so the path through the states is observed, not inferred.
    await probe.query(`
      CREATE TABLE scan_status_log (n bigserial PRIMARY KEY, scan_id text, from_status text, to_status text, step_count int);
      CREATE FUNCTION log_scan_status() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.status IS DISTINCT FROM OLD.status THEN
          INSERT INTO scan_status_log (scan_id, from_status, to_status, step_count)
          VALUES (NEW.id, OLD.status, NEW.status, NEW.step_count);
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER scans_status_log AFTER UPDATE ON scans FOR EACH ROW EXECUTE FUNCTION log_scan_status();
    `);
  });

  afterAll(async () => {
    // Let every started run finish before the pools close, so no step writes into a closed client.
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const { rows } = await probe.query(
        "SELECT count(*)::int AS n FROM scans WHERE status NOT IN ('complete','failed')",
      );
      if (rows[0].n === 0) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    delete process.env.BOTID_DEV_BYPASS;
    delete process.env.SOLANA_RPC_URL;
    await helius?.close();
    await probe?.end();
    await admin?.end();
  });

  it("POST a valid wallet → 202, and the scan reaches complete through reading → pricing → recording", async () => {
    const res = await post({ wallet: randomWallet() }, freshIp());
    expect(res.status).toBe(202);
    const { id, status } = createScanResponseSchema.parse(await res.json());
    expect(status).toBe("queued");

    const final = await waitForStatus(id, (s) => s === "complete" || s === "failed");
    expect(final.status).toBe("complete");
    expect(final.counters.stepCount).toBeLessThanOrEqual(MAX_STEPS_PER_SCAN);
    expect(final.counters.stepCount).toBe(3);
    expect(final.errorCode).toBeNull();

    const { rows } = await probe.query(
      "SELECT from_status, to_status, step_count FROM scan_status_log WHERE scan_id = $1 ORDER BY n",
      [id],
    );
    expect(rows).toEqual([
      { from_status: "queued", to_status: "reading", step_count: 1 },
      { from_status: "reading", to_status: "pricing", step_count: 2 },
      { from_status: "pricing", to_status: "recording", step_count: 3 },
      { from_status: "recording", to_status: "complete", step_count: 3 },
    ]);
  });

  it("two POSTs with the same wallet on the same UTC day return the same id; another wallet gets another id", async () => {
    const ip = freshIp();
    const wallet = randomWallet();
    const first = await post({ wallet }, ip);
    const second = await post({ wallet }, ip);
    const other = await post({ wallet: randomWallet() }, ip);
    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    expect(other.status).toBe(202);
    const a = createScanResponseSchema.parse(await first.json());
    const b = createScanResponseSchema.parse(await second.json());
    const c = createScanResponseSchema.parse(await other.json());
    expect(b.id).toBe(a.id);
    expect(c.id).not.toBe(a.id);
  });

  it("a failed scan releases its dedupe key, so a same-day retry starts a new scan", async () => {
    const ip = freshIp();
    const wallet = randomWallet();
    const first = createScanResponseSchema.parse(await (await post({ wallet }, ip)).json());
    await waitForStatus(first.id, (s) => s === "complete");
    // Simulate the failure path's write (failScan) on a finished scan's key holder.
    await probe.query("UPDATE scans SET status = 'failed', dedupe_key = NULL WHERE id = $1", [first.id]);
    const retry = await post({ wallet }, ip);
    expect(retry.status).toBe(202);
    expect(createScanResponseSchema.parse(await retry.json()).id).not.toBe(first.id);
  });

  it("a scan at the step ceiling fails with step_ceiling and releases its dedupe key", async () => {
    const id = newScanId();
    await probe.query(
      "INSERT INTO scans (id, wallet, step_count, dedupe_key) VALUES ($1, $2, $3, $4)",
      [id, randomWallet(), MAX_STEPS_PER_SCAN, `test-${id}`],
    );
    await workflowJobRunner.start(id);
    const final = await waitForStatus(id, (s) => s === "failed" || s === "complete");
    expect(final.status).toBe("failed");
    expect(final.errorCode).toBe("step_ceiling");
    expect(final.counters.stepCount).toBe(MAX_STEPS_PER_SCAN);
    const { rows } = await probe.query("SELECT dedupe_key FROM scans WHERE id = $1", [id]);
    expect(rows[0].dedupe_key).toBeNull();
  });

  it("an invalid address returns 400 invalid_wallet; an unknown id returns 404 in the same shape", async () => {
    const bad = await post({ wallet: "not-a-wallet" }, freshIp());
    expect(bad.status).toBe(400);
    const badBody = apiErrorSchema.parse(await bad.json());
    expect(badBody.code).toBe("invalid_wallet");
    expect(badBody.message.length).toBeGreaterThan(0);

    const notJson = await post("{", freshIp());
    expect(notJson.status).toBe(400);
    expect(apiErrorSchema.parse(await notJson.json()).code).toBe("invalid_request");

    for (const id of [newScanId(), "nope", "../etc/passwd"]) {
      const res = await api.get(id);
      expect(res.status).toBe(404);
      expect(apiErrorSchema.parse(await res.json())).toEqual({ code: "not_found", message: "No scan with that id." });
    }
  });

  it("the 6th POST from one IP within an hour returns 429 with Retry-After", async () => {
    const ip = freshIp();
    for (let i = 0; i < 5; i++) expect((await post({ wallet: randomWallet() }, ip)).status).toBe(202);
    const sixth = await post({ wallet: randomWallet() }, ip);
    expect(sixth.status).toBe(429);
    expect(apiErrorSchema.parse(await sixth.json()).code).toBe("rate_limited");
    const retryAfter = Number(sixth.headers.get("retry-after"));
    // One token refills every 720 s (5 per hour).
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(720);
    // Another IP is unaffected.
    expect((await post({ wallet: randomWallet() }, freshIp())).status).toBe(202);
  });

  it("concurrent POSTs from one IP never overspend the bucket (atomic take)", async () => {
    const ip = freshIp();
    const statuses = await Promise.all(Array.from({ length: 10 }, () => post({ wallet: randomWallet() }, ip)).map(
      async (p) => (await p).status,
    ));
    expect(statuses.filter((s) => s === 202)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
  });

  it("hitting the daily cap returns 503 daily_cap", async () => {
    // A future UTC day gives a fresh daily bucket; the cap is lowered through the injected config.
    const day = new Date(Date.now() + 2 * 86_400_000);
    now = () => day;
    dailyCap = 2;
    try {
      expect((await post({ wallet: randomWallet() }, freshIp())).status).toBe(202);
      expect((await post({ wallet: randomWallet() }, freshIp())).status).toBe(202);
      const over = await post({ wallet: randomWallet() }, freshIp());
      expect(over.status).toBe(503);
      expect(apiErrorSchema.parse(await over.json()).code).toBe("daily_cap");
      expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
      // The cap is read per request: raising it lets the next scan through the same day.
      dailyCap = 3;
      expect((await post({ wallet: randomWallet() }, freshIp())).status).toBe(202);
      expect((await post({ wallet: randomWallet() }, freshIp())).status).toBe(503);
    } finally {
      now = () => new Date();
      dailyCap = 1_000;
    }
  });

  it("a request BotID classifies as a bot returns 403; a human request passes", async () => {
    try {
      process.env.BOTID_DEV_BYPASS = "BAD-BOT";
      const bot = await post({ wallet: randomWallet() }, freshIp());
      expect(bot.status).toBe(403);
      expect(apiErrorSchema.parse(await bot.json()).code).toBe("bot");

      process.env.BOTID_DEV_BYPASS = "GOOD-BOT";
      expect((await post({ wallet: randomWallet() }, freshIp())).status).toBe(403);

      process.env.BOTID_DEV_BYPASS = "HUMAN";
      expect((await post({ wallet: randomWallet() }, freshIp())).status).toBe(202);
    } finally {
      delete process.env.BOTID_DEV_BYPASS;
    }
  });

  it("no raw IP appears in logs (only its sha256)", async () => {
    const ip = "198.51.100.77";
    logLines.length = 0;
    expect((await post({ wallet: randomWallet() }, ip)).status).toBe(202);
    for (let i = 0; i < 5; i++) await post({ wallet: randomWallet() }, ip); // includes a 429 warning line
    const all = logLines.join("");
    expect(logLines.length).toBeGreaterThanOrEqual(2);
    expect(all).toContain('"scanId"');
    expect(all).toContain('"step":"api"');
    expect(all).toContain("per-IP limit");
    expect(all).not.toContain(ip);
    expect(all).not.toContain("10.0.0.1");
    expect(all).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
  });
});
