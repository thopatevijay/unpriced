// M1-03 history read against docker Postgres, replaying the recorded M0-03 Helius responses through the
// product's HTTP client. Runs when TEST_DATABASE_URL or DATABASE_URL_UNPOOLED points at a LOCAL Postgres
// (CI sets TEST_DATABASE_URL); skips otherwise. Own database `unpriced_read_step_test_<time>_<hex>`, one per run (stale ones pruned).
// In the `workflow` vitest project, so one test drives the real Workflow (Local World) end to end.
import { randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getScan, insertScan, type AnyDb } from "@/adapters/db";
import { createHeliusClient, type HeliusHistoryClient } from "@/adapters/helius/client";
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { createLogger } from "@/adapters/logging/logger";
import { workflowJobRunner } from "@/adapters/workflow/job-runner";
import { createScanHandlers } from "@/app/api/scans/handlers";
import { normalise } from "@/core/ledger/normalise";
import { eventsResponseSchema, type EventResponse } from "@/core/scans/api-schemas";
import { newScanId } from "@/core/scans/ids";
import { MAX_STEPS_PER_SCAN } from "@/core/scans/limits";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { runReadChunk, type ReadDeps } from "@/workflows/read-history";
import { readDepsFromEnv } from "@/workflows/read-step-deps";
import {
  recordedTransactions,
  replayFetch,
  startReplayServer,
  WALLET_SCRIPTS,
} from "../helpers/helius-replay";
import { legTotals, ownerTruth } from "../helpers/ledger-truth";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
const TEST_DB = "unpriced_read_step_test";
const KEY = `m103-test-key-${randomBytes(8).toString("hex")}`;
const RPC = `https://mainnet.helius-rpc.com/?api-key=${KEY}`;

const logLines: string[] = [];
const log = createLogger({
  level: "debug",
  destination: new Writable({
    write(chunk: Buffer, _enc, done) {
      logLines.push(chunk.toString());
      done();
    },
  }),
});

let probe: Pool;
const db = (): AnyDb => getDb();

async function newScan(wallet: string): Promise<string> {
  const id = newScanId();
  await insertScan(db(), { id, wallet, status: "reading" });
  return id;
}

function deps(client: HeliusHistoryClient, maxTransactions = 20_000): ReadDeps {
  return { db: db(), client, log, maxTransactions };
}

/** Runs read chunks until done, as the workflow would. */
async function readAll(d: ReadDeps, scanId: string): Promise<number> {
  for (let chunks = 1; chunks <= 20; chunks++) {
    if ((await runReadChunk(d, scanId, false)).done) return chunks;
  }
  throw new Error("read did not finish");
}

async function stored(scanId: string) {
  const { rows } = await probe.query<{ n: string; distinct: string }>(
    "SELECT count(*) AS n, count(DISTINCT signature) AS distinct FROM events WHERE scan_id = $1",
    [scanId],
  );
  return { rows: Number(rows[0]?.n), distinct: Number(rows[0]?.distinct) };
}

async function allEvents(scanId: string, limit = 7): Promise<EventResponse[]> {
  const api = createScanHandlers({
    db,
    jobRunner: async () => workflowJobRunner,
    checkBot: async () => "human",
    logger: log,
    dailyCap: () => 1000,
    now: () => new Date(),
  });
  const out: EventResponse[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 1000; pages++) {
    const url = new URL(`http://localhost/api/scans/${scanId}/events?limit=${limit}`);
    if (cursor) url.searchParams.set("cursor", cursor);
    const res = await api.listEvents(scanId, url);
    expect(res.status).toBe(200);
    const body = eventsResponseSchema.parse(await res.json());
    out.push(...body.events);
    cursor = body.nextCursor;
    if (!cursor) return out;
  }
  throw new Error("events did not end");
}

describe.skipIf(!isLocal)("read step (M1-03)", () => {
  let admin: Pool;

  beforeAll(async () => {
    const scratch = await createScratch(baseUrl, TEST_DB);
    admin = scratch.admin;
    const url = new URL(scratch.url);
    process.env.DATABASE_URL = url.toString();
    probe = new Pool({ connectionString: url.toString(), max: 2 });
    await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  describe("fixture replay on the 5 recorded wallets", () => {
    for (const [label, { address, script }] of Object.entries(WALLET_SCRIPTS)) {
      it(`${label}: stores every recorded transaction once, legs sum to the owner's deltas`, async () => {
        const { fetch } = replayFetch(script);
        const scanId = await newScan(address);
        await readAll(deps(createHeliusClient({ rpcUrl: RPC, fetch })), scanId);
        const txs = recordedTransactions(script).map((t) => gtfaFullItemSchema.parse(t));
        const counts = await stored(scanId);
        expect(counts.distinct).toBe(txs.length);
        // M4-10: a post-swap send is its own transfer_out event (same signature, its own ixIndex).
        const expectedRows = txs.reduce((n, tx) => n + normalise(tx, address).length, 0);
        expect(counts.rows).toBe(expectedRows);
        expect(counts.rows - counts.distinct).toBe(label === "pumpfun-trader" ? 2 : 0);

        const events = await allEvents(scanId, 50);
        const bySig = new Map<string, EventResponse[]>();
        for (const e of events) bySig.set(e.signature, [...(bySig.get(e.signature) ?? []), e]);
        for (const tx of txs) {
          const sig = tx.transaction.signatures[0] ?? "";
          const all = bySig.get(sig) ?? [];
          expect(all.length, sig).toBeGreaterThan(0);
          expect(legTotals(all), sig).toEqual(ownerTruth(tx, address));
        }
        const scan = await getScan(db(), scanId);
        expect(scan?.counters.txRead).toBe(txs.length);
        expect(scan?.counters.heliusCredits).toBeGreaterThan(0);
      });
    }
  });

  it("resume: a read killed after page 1 resumes at page 2; same rows, no page read twice", async () => {
    const { address, script } = WALLET_SCRIPTS["pumpfun-trader"]!;
    const clean = replayFetch(script);
    const cleanScan = await newScan(address);
    await readAll(deps(createHeliusClient({ rpcUrl: RPC, fetch: clean.fetch })), cleanScan);

    const replay = replayFetch(script);
    const inner = createHeliusClient({ rpcUrl: RPC, fetch: replay.fetch });
    let fullCalls = 0;
    const killing: HeliusHistoryClient = {
      signatures: (a, r) => inner.signatures(a, r),
      full: async (a, r) => {
        fullCalls += 1;
        if (fullCalls === 2) throw new Error("killed: step process died after page 1");
        return inner.full(a, r);
      },
    };
    const scanId = await newScan(address);
    await expect(runReadChunk(deps(killing), scanId, false)).rejects.toThrow(/killed/);
    expect((await stored(scanId)).distinct).toBe(50);
    await readAll(deps(killing), scanId);

    expect(await stored(scanId)).toEqual(await stored(cleanScan));
    const full = replay.calls.filter((c) => c.mode === "full");
    expect(full.map((c) => c.paginationToken)).toEqual(clean.calls.filter((c) => c.mode === "full").map((c) => c.paginationToken));
    expect(new Set(full.map((c) => c.paginationToken)).size).toBe(full.length);
    expect(new Set(full.map((c) => c.served)).size).toBe(full.length);
    expect(replay.calls.length).toBe(clean.calls.length);
  });

  it("pre-flight: over SCAN_MAX_TRANSACTIONS stores exactly the cap and records truncated(tx_cap)", async () => {
    const { address, script } = WALLET_SCRIPTS["pumpfun-trader"]!;
    const { fetch } = replayFetch(script);
    const scanId = await newScan(address);
    await readAll(deps(createHeliusClient({ rpcUrl: RPC, fetch }), 30), scanId);
    expect((await stored(scanId)).distinct).toBe(30);
    const scan = await getScan(db(), scanId);
    expect(scan).toMatchObject({ historyCoverage: "truncated", historyCoverageReason: "tx_cap" });
    expect(scan?.counters).toMatchObject({ txTotal: 30, txRead: 30 });
  });

  it("chunk budget: a chunk stops when its time is spent; the last allowed chunk truncates as step_ceiling", async () => {
    const { address, script } = WALLET_SCRIPTS["pumpfun-trader"]!;
    const { fetch } = replayFetch(script);
    let clock = 0;
    const d: ReadDeps = { ...deps(createHeliusClient({ rpcUrl: RPC, fetch })), budgetMs: 1_000, now: () => (clock += 600) };
    const scanId = await newScan(address);
    expect(await runReadChunk(d, scanId, false)).toMatchObject({ done: false, pages: 1, stored: 50 });
    // Page 2 (full-p2) holds the 2 swaps whose post-swap send is its own transfer_out event (M4-10): 50 txs, 52 events.
    expect(await runReadChunk(d, scanId, true)).toMatchObject({ done: true, pages: 1, stored: 52 });
    const scan = await getScan(db(), scanId);
    // Both recorded pages were read, but the terminal page was not: the read ends at the ceiling.
    expect(scan).toMatchObject({ historyCoverage: "truncated", historyCoverageReason: "step_ceiling" });
    expect(scan?.counters.txRead).toBe(100);
  });

  it("a wallet with pre-Dec-2022 activity records pre_2022_gap; others record complete", async () => {
    for (const [label, expected] of [["pre-dec-2022", "pre_2022_gap"], ["token2022-holder", "complete"]] as const) {
      const { address, script } = WALLET_SCRIPTS[label]!;
      const { fetch } = replayFetch(script);
      const scanId = await newScan(address);
      await readAll(deps(createHeliusClient({ rpcUrl: RPC, fetch })), scanId);
      expect((await getScan(db(), scanId))?.historyCoverage, label).toBe(expected);
    }
  });

  it("a failed range truncates the read as rpc_error_range; the read still finishes", async () => {
    const { address, script } = WALLET_SCRIPTS["pumpfun-trader"]!;
    // Call 3 = the second full page: answered with the recorded JSON-RPC error envelope.
    const { fetch } = replayFetch({ ...script, inject: { 3: "errors-and-limits/error-invalid-limit.json" } });
    const scanId = await newScan(address);
    await readAll(deps(createHeliusClient({ rpcUrl: RPC, fetch, sleep: async () => {} })), scanId);
    const scan = await getScan(db(), scanId);
    expect(scan).toMatchObject({ historyCoverage: "truncated", historyCoverageReason: "rpc_error_range" });
    expect(scan?.counters.txRead).toBe(50);
  });

  it("GET /api/scans/:id/events pages through every event with no gaps or repeats", async () => {
    const { address, script } = WALLET_SCRIPTS["jupiter-multihop"]!;
    const { fetch } = replayFetch(script);
    const scanId = await newScan(address);
    await readAll(deps(createHeliusClient({ rpcUrl: RPC, fetch })), scanId);
    const { rows } = await probe.query<{ signature: string }>(
      "SELECT signature FROM events WHERE scan_id = $1 ORDER BY block_time, signature, ix_index",
      [scanId],
    );
    for (const limit of [1, 7, 100, 500]) {
      const events = await allEvents(scanId, limit);
      expect(events.map((e) => e.signature), `limit ${limit}`).toEqual(rows.map((r) => r.signature));
    }
    const api = createScanHandlers({ db, jobRunner: async () => workflowJobRunner, checkBot: async () => "human", logger: log, dailyCap: () => 1, now: () => new Date() });
    expect((await api.listEvents(scanId, new URL("http://x/?cursor=nope"))).status).toBe(400);
    expect((await api.listEvents(scanId, new URL("http://x/?limit=0"))).status).toBe(400);
    expect((await api.listEvents(newScanId(), new URL("http://x/"))).status).toBe(404);
  });

  it("workflow: a 429 with Retry-After: 2 delays the retry ≥ 2 s and the scan completes", async () => {
    const { address, script } = WALLET_SCRIPTS["token2022-holder"]!;
    // Calls 0–1 are the pre-flight; call 2 (the first full page) gets the 429.
    const server = await startReplayServer({ ...script, inject: { 2: "errors-and-limits/error-429-retry-after-2.json" } });
    process.env.SOLANA_RPC_URL = `${server.url}?api-key=${KEY}`;
    try {
      const id = newScanId();
      await insertScan(db(), { id, wallet: address });
      await workflowJobRunner.start(id);
      let scan = await getScan(db(), id);
      for (const until = Date.now() + 45_000; Date.now() < until && !["complete", "failed"].includes(scan?.status ?? ""); ) {
        await new Promise((r) => setTimeout(r, 200));
        scan = await getScan(db(), id);
      }
      expect(scan?.status).toBe("complete");
      expect(scan?.counters.txRead).toBe(50);
      expect(scan?.counters.stepCount).toBeLessThanOrEqual(MAX_STEPS_PER_SCAN);
      const i = server.calls.findIndex((c) => c.served.includes("429"));
      expect(i).toBe(2);
      expect(server.calls[i + 1]!.at - server.calls[i]!.at).toBeGreaterThanOrEqual(2000);
    } finally {
      delete process.env.SOLANA_RPC_URL;
      await server.close();
    }
  });

  it("no key in logs: neither the Helius key nor the key-bearing URL reaches the logs or any DB row", async () => {
    const { address, script } = WALLET_SCRIPTS["pumpfun-trader"]!;
    const server = await startReplayServer({
      ...script,
      inject: { 2: "errors-and-limits/error-429-burst.json", 4: "errors-and-limits/error-invalid-limit.json" },
    });
    const rpcUrl = `${server.url}?api-key=${KEY}`;
    try {
      const scanId = await newScan(address);
      await readAll(readDepsFromEnv(db(), log, { SOLANA_RPC_URL: rpcUrl, HELIUS_RPS_LIMIT: "50" }), scanId);
      expect((await getScan(db(), scanId))?.historyCoverageReason).toBe("rpc_error_range");
    } finally {
      await server.close();
    }
    expect(logLines.length).toBeGreaterThan(3);
    expect(logLines.some((l) => l.includes("history range unreadable"))).toBe(true);
    expect(logLines.some((l) => l.includes("helius attempt failed"))).toBe(true);
    const logs = logLines.join("");
    expect(logs.includes(KEY)).toBe(false);
    expect(logs.includes(rpcUrl)).toBe(false);

    const { rows: tables } = await probe.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
    );
    expect(tables.length).toBeGreaterThan(5);
    let dump = "";
    for (const { table_name } of tables) {
      const { rows } = await probe.query<{ row: string }>(`SELECT t::text AS row FROM "${table_name}" t`);
      dump += rows.map((r) => r.row).join("\n");
    }
    expect(dump.length).toBeGreaterThan(1000);
    expect(dump.includes(KEY)).toBe(false);
    expect(dump.includes("api-key")).toBe(false);
  });
});

