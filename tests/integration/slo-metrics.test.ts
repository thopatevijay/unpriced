// M4-08 SLO metrics against a LOCAL Postgres (createScratch; VITEST_REQUIRE_DB=1 makes a missing one fail):
// `duration_ms` is written in the same UPDATE as each state change and the failure, a waiting spell spans parks
// and ends when a price chunk runs without parking, and the daily cron computes the SLO over the last 24 h.
import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { advanceScan, endWaitingSpell, failScan, getScan } from "@/adapters/db";
import { loadSloScans } from "@/adapters/db/slo";
import { GET } from "@/app/api/cron/retention/route";
import { newScanId } from "@/core/scans/ids";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
const TEST_DB = "unpriced_m408_slo";
const SECRET = `m408-${randomBytes(16).toString("hex")}`;
const WALLET = "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY";

let probe: Pool;

const q = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await probe.query<T>(text, params)).rows;

/** A scan created `agoMs` ago in `status`, with an optional final duration and transaction count. */
async function scan(status: string, agoMs: number, durationMs: number | null = null, txTotal = 100): Promise<string> {
  const id = newScanId();
  await q(
    `INSERT INTO scans (id, wallet, status, created_at, duration_ms, tx_total) VALUES ($1, $2, $3, now() - make_interval(secs => $4::double precision / 1000), $5, $6)`,
    [id, WALLET, status, agoMs, durationMs, txTotal],
  );
  return id;
}

const cron = () => GET(new Request("http://localhost/api/cron/retention", { headers: { authorization: `Bearer ${SECRET}` } }));

describe.skipIf(!isLocal)("SLO metrics (M4-08)", () => {
  let admin: Pool;

  beforeAll(async () => {
    const scratch = await createScratch(baseUrl, TEST_DB);
    admin = scratch.admin;
    process.env.DATABASE_URL = scratch.url;
    process.env.CRON_SECRET = SECRET;
    probe = new Pool({ connectionString: scratch.url, max: 2 });
    await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  beforeEach(async () => {
    await q("DELETE FROM scans");
  });

  it("writes duration_ms with every state change and the failure", async () => {
    const db = getDb();
    const id = await scan("queued", 5_000);
    const reading = await advanceScan(db, { id, from: "queued", fromStepCount: 0, to: "reading", countStep: true });
    expect(reading?.durationMs).toBeGreaterThanOrEqual(5_000);
    expect(reading?.durationMs).toBeLessThan(60_000);
    const failed = await failScan(db, id, "step_failed");
    expect(failed?.status).toBe("failed");
    expect(failed?.durationMs).toBeGreaterThanOrEqual(reading!.durationMs!);
  });

  it("a waiting spell spans parks, ends after a chunk without parking, and is cleared by any other state", async () => {
    const db = getDb();
    const id = await scan("pricing", 1_000);
    const park1 = await advanceScan(db, { id, from: "pricing", fromStepCount: 0, to: "waiting_for_data", countStep: false });
    expect(park1?.waitingSince).toBeInstanceOf(Date);
    const resumed = await advanceScan(db, { id, from: "waiting_for_data", fromStepCount: 0, to: "pricing", countStep: true });
    const park2 = await advanceScan(db, { id, from: "pricing", fromStepCount: 1, to: "waiting_for_data", countStep: false });
    expect(resumed?.waitingSince?.getTime()).toBe(park1!.waitingSince!.getTime());
    expect(park2?.waitingSince?.getTime()).toBe(park1!.waitingSince!.getTime());
    await advanceScan(db, { id, from: "waiting_for_data", fromStepCount: 1, to: "pricing", countStep: true });
    await endWaitingSpell(db, id);
    expect((await getScan(db, id))?.waitingSince).toBeNull();
    await advanceScan(db, { id, from: "pricing", fromStepCount: 2, to: "waiting_for_data", countStep: false });
    const recording = await advanceScan(db, { id, from: "waiting_for_data", fromStepCount: 2, to: "recording", countStep: true });
    expect(recording?.waitingSince).toBeNull();
  });

  it("the cron reports the SLO over the last 24 h: 5 eligible with one slow is a breach", async () => {
    await Promise.all([1, 2, 3, 4].map(() => scan("complete", 60_000, 90_000)));
    await scan("partial", 60_000, 180_001);
    await scan("complete", 60_000, 999_000, 2_001); // over 2k transactions: not eligible
    await scan("pricing", 60_000, 10_000); // still running: not eligible
    await scan("complete", 25 * 3_600_000, 999_000); // outside the window
    const res = await cron();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { slo: unknown };
    expect(body.slo).toEqual({ eligible: 5, withinTarget: 4, failed: 0, share: 0.8, breach: true });
  });

  it("the cron does not alert below 5 eligible scans", async () => {
    await scan("failed", 60_000, 5_000);
    await scan("complete", 60_000, 500_000);
    const body = (await (await cron()).json()) as { slo: unknown };
    expect(body.slo).toEqual({ eligible: 2, withinTarget: 0, failed: 1, share: 0, breach: false });
    expect(await loadSloScans(getDb(), new Date(Date.now() - 3_600_000))).toHaveLength(2);
  });
});
