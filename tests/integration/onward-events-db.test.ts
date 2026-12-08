// M4-10 AC5 (fix list and stored exports): the swap (ixIndex 0) and onward transfer_out (ixIndex 4) of `4pcL2Hj8…`
// share a signature. Stored under the natural key (scan_id, signature, ix_index), both come back from the fix list
// (every page, keyset cursor included) and from the export loader, each with its own legs and assignments.
// Skips unless TEST_DATABASE_URL / DATABASE_URL_UNPOOLED is local; refuses any non-local host.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertPriceAssignments, insertScan, upsertEvents, upsertLegs, upsertReceipt, type LegPriceAssignment } from "@/adapters/db";
import { loadExportScan } from "@/adapters/db/exports";
import { listFixPage, type FixEvent } from "@/adapters/db/fix-list";
import { newScanId } from "@/core/scans/ids";
import * as schema from "@/db/schema";
import { createScratch, resolveLocalDb } from "../helpers/local-db";
import { onwardPrices } from "../helpers/onward-events";

const { url, isLocal } = resolveLocalDb();
const WALLET = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";

describe.skipIf(!isLocal)("two events, one signature: fix list and export loader (M4-10)", () => {
  let pool: Pool;
  let admin: Pool | undefined;
  let db: NodePgDatabase<typeof schema>;
  let scanId: string;
  const priced = onwardPrices();
  const signature = priced[0]!.event.signature;

  beforeAll(async () => {
    const scratch = await createScratch(url, "unpriced_onward_events_test");
    admin = scratch.admin;
    pool = new Pool({ connectionString: scratch.url, max: 2 });
    db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    scanId = newScanId();
    await insertScan(db, { id: scanId, wallet: WALLET, historyCoverage: "complete", historyCoverageReason: null, status: "complete" });
    const rows = await upsertEvents(db, scanId, priced.map(({ event: e }) => ({ signature: e.signature, ixIndex: e.ixIndex, slot: e.slot, blockTime: e.blockTime, kind: e.kind, notes: e.notes })));
    const receiptId = await upsertReceipt(db, {
      endpoint: "/coins/usd-coin/market_chart/range", params: { vs_currency: "usd", from: "1796248800", to: "1804032000" }, fetchedAt: new Date("2026-12-07T03:40:18.755Z"),
      responseSha256: "c".repeat(64), pool: null, dex: null, block: null, candleTs: null, liquidityUsd: null, publicLinks: [],
    });
    for (const [i, { event, prices }] of priced.entries()) {
      const legIds = await upsertLegs(db, rows[i]!.id, event.legs);
      await insertPriceAssignments(db, prices.map((p, n): LegPriceAssignment => {
        const a = p.assignment;
        return a.tier === "needs_review" ? { ...a, legId: legIds[n]!, receiptId: null } : { ...a, legId: legIds[n]!, receiptId };
      }));
    }
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.end();
  });

  const shape = (events: readonly FixEvent[]) => events.map((e) => [e.signature, e.ixIndex, e.kind, e.legs.map((l) => l.n)]);

  it("stores two events for one signature (no upsert collision)", async () => {
    const { rows } = await pool.query<{ ix_index: number }>("SELECT ix_index FROM events WHERE scan_id = $1 ORDER BY ix_index", [scanId]);
    expect(rows.map((r) => r.ix_index)).toEqual([0, 4]);
  });

  it("the fix list returns both events, each with its own legs", async () => {
    const page = await listFixPage(db, scanId, { view: "all", after: null, limit: 10 });
    expect(shape(page).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([
      [signature, 0, "swap", [0, 1, 2]],
      [signature, 4, "transfer_out", [0]],
    ]);
    const send = page.find((e) => e.ixIndex === 4)!;
    expect(send.legs[0]!.tier).toBe("stable_reference");
  });

  it("the keyset cursor (signature, ixIndex) pages through both without skipping or repeating", async () => {
    const first = await listFixPage(db, scanId, { view: "all", after: null, limit: 1 });
    const head = first[0]!;
    const after = { valueUsd: head.sortValue, blockTime: head.blockTime, signature: head.signature, ixIndex: head.ixIndex };
    const second = await listFixPage(db, scanId, { view: "all", after, limit: 1 });
    expect(second).toHaveLength(1);
    expect([head.ixIndex, second[0]!.ixIndex].sort()).toEqual([0, 4]);
  });

  it("the export loader returns both events in (block time, signature, ixIndex) order", async () => {
    const scan = await loadExportScan(db, scanId, { fiat: "usd", origin: "https://unpriced.test", now: new Date("2026-12-08T00:00:00Z") });
    expect(scan!.events.map((e) => [e.signature, e.ixIndex, e.kind, e.legs.length])).toEqual([
      [signature, 0, "swap", 3],
      [signature, 4, "transfer_out", 1],
    ]);
  });
});
