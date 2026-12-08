// M1-01 schema invariants, against a real Postgres (docker, `make up`). Runs when TEST_DATABASE_URL or
// DATABASE_URL_UNPOOLED points at a local database (CI sets TEST_DATABASE_URL to its Postgres
// service), and skips otherwise.
// It refuses any non-local host, so it can never write to Neon.
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  insertPriceAssignments,
  insertScan,
  upsertDeadRecords,
  upsertEvents,
  upsertLegs,
  upsertReceipt,
} from "@/adapters/db";
import * as schema from "@/db/schema";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url, isLocal } = resolveLocalDb();

const U64_MAX = "18446744073709551615";
const SHA = "a".repeat(64);

/** SQLSTATE of a failed query (drizzle wraps the driver error in `cause`). */
async function sqlState(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (error) {
    let e: unknown = error;
    while (e instanceof Error) {
      const code = (e as Error & { code?: unknown }).code;
      if (typeof code === "string") return code;
      e = e.cause;
    }
    throw error;
  }
}

const event = (signature: string, ixIndex = 0): Omit<WalletEvent, "legs"> => ({
  signature,
  ixIndex,
  slot: 300_000_000,
  blockTime: new Date("2026-06-01T12:00:00Z"),
  kind: "swap",
  notes: null,
});

const leg = (n: number, rawAmount = "1000000"): Leg => ({
  n,
  mint: "So11111111111111111111111111111111111111112",
  rawAmount,
  decimals: 9,
  direction: "in",
  uiMultiplier: null,
  role: "trade",
});

describe.skipIf(!isLocal)("db schema (M1-01)", () => {
  let pool: Pool;
  let admin: Pool | undefined;
  let db: NodePgDatabase<typeof schema>;
  let scanId: string;
  let legIds: number[];
  let receiptId: number;

  beforeAll(async () => {
    const scratch = await createScratch(url, "unpriced_db_schema_test");
    admin = scratch.admin;
    pool = new Pool({ connectionString: scratch.url, max: 2 });
    db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    scanId = await newScan();
    const [ev] = await upsertEvents(db, scanId, [event(`sig-${scanId}`)]);
    if (!ev) throw new Error("no event");
    legIds = await upsertLegs(db, ev.id, [leg(0), leg(1), leg(2), leg(3)]);
    receiptId = await upsertReceipt(db, {
      endpoint: "/onchain/networks/solana/pools/x/ohlcv/minute",
      params: { scan: scanId },
      fetchedAt: new Date(),
      responseSha256: SHA,
      pool: "x",
      dex: null,
      block: null,
      candleTs: null,
      liquidityUsd: null,
      publicLinks: [],
    });
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.end();
  });

  async function newScan(): Promise<string> {
    const id = randomBytes(16).toString("hex");
    await insertScan(db, { id, wallet: "11111111111111111111111111111111" });
    return id;
  }

  const assign = (values: typeof schema.priceAssignments.$inferInsert) =>
    db.insert(schema.priceAssignments).values(values);

  it("rejects a non-needs_review assignment without a receipt (CHECK)", async () => {
    const state = await sqlState(assign({ legId: legIds[0]!, tier: "own_fill", usdUnitPrice: "1.5" }));
    expect(state).toBe("23514");
  });

  it("rejects needs_review without a reason (CHECK)", async () => {
    const state = await sqlState(assign({ legId: legIds[0]!, tier: "needs_review" }));
    expect(state).toBe("23514");
  });

  it("allows exactly one assignment per leg", async () => {
    const legId = legIds[1]!;
    await insertPriceAssignments(db, [{ legId, tier: "candle", usdUnitPrice: "2.25", receiptId, reason: null }]);
    const state = await sqlState(
      insertPriceAssignments(db, [{ legId, tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "no_market" }]),
    );
    expect(state).toBe("23505");
  });

  it("upserting the same event twice leaves one row", async () => {
    const sig = `dup-${scanId}`;
    const first = await upsertEvents(db, scanId, [event(sig, 3)]);
    const second = await upsertEvents(db, scanId, [{ ...event(sig, 3), kind: "transfer_in" }]);
    expect(second[0]?.id).toBe(first[0]?.id);
    const rows = await db.select().from(schema.events).where(eq(schema.events.signature, sig));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe("transfer_in");
  });

  it("round-trips raw_amount u64 max exactly and rejects u64 max + 1", async () => {
    const [ev] = await upsertEvents(db, scanId, [event(`u64-${scanId}`)]);
    const [id] = await upsertLegs(db, ev!.id, [leg(0, U64_MAX)]);
    const [row] = await db.select().from(schema.legs).where(eq(schema.legs.id, id!));
    expect(row?.rawAmount).toBe(U64_MAX);
    expect(await sqlState(upsertLegs(db, ev!.id, [leg(1, "18446744073709551616")]))).toBe("23514");
  });

  it("deleting a scan removes its events, legs, assignments and dead records", async () => {
    const id = await newScan();
    const [ev] = await upsertEvents(db, id, [event(`cascade-${id}`)]);
    const ids = await upsertLegs(db, ev!.id, [leg(0), leg(1)]);
    await insertPriceAssignments(db, [
      { legId: ids[0]!, tier: "own_fill", usdUnitPrice: "0.001", receiptId, reason: null },
      { legId: ids[1]!, tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "budget" },
    ]);
    await upsertDeadRecords(db, id, [
      {
        mint: "DeadMint1111111111111111111111111111111111",
        lastTradeAt: null,
        lastTradeUsd: null,
        lastTradePriceUsd: null,
        lastTradePriceSource: null,
        liquiditySeries: [],
        reserveUsdNow: "12.5",
        poolStatus: [],
        topHolderShare: null,
        securityFlags: null,
        deadRule: "reserve_below_100",
        recordCoverage: ["top_holder_share"],
        receiptIds: [receiptId],
        factReceipts: { reserve_usd_now: [receiptId], dead_rule: [receiptId] },
      },
    ]);

    await db.delete(schema.scans).where(eq(schema.scans.id, id));

    const [events, legs, assignments, dead] = await Promise.all([
      db.select().from(schema.events).where(eq(schema.events.scanId, id)),
      db.select().from(schema.legs).where(inArray(schema.legs.id, ids)),
      db.select().from(schema.priceAssignments).where(inArray(schema.priceAssignments.legId, ids)),
      db.select().from(schema.deadRecords).where(eq(schema.deadRecords.scanId, id)),
    ]);
    expect([events.length, legs.length, assignments.length, dead.length]).toEqual([0, 0, 0, 0]);
    // Receipts are shared evidence, not scan data: they survive the delete.
    const kept = await db.select().from(schema.receipts).where(eq(schema.receipts.id, receiptId));
    expect(kept).toHaveLength(1);
  });

  it("upserting the same receipt twice returns the same id", async () => {
    const again = await upsertReceipt(db, {
      endpoint: "/onchain/networks/solana/pools/x/ohlcv/minute",
      params: { scan: scanId },
      fetchedAt: new Date(),
      responseSha256: SHA,
      pool: "x",
      dex: null,
      block: null,
      candleTs: null,
      liquidityUsd: null,
      publicLinks: [],
    });
    expect(again).toBe(receiptId);
  });
});
