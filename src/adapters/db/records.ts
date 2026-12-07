import { and, asc, eq, ne, sql } from "drizzle-orm";
import { deadRecords, events, legs, type DeadRecordRow } from "@/db/schema";
import type { DeadMarketRecord } from "@/core/records/types";
import type { AnyDb } from "./types";

/** Upserts dead-market records on `(scan_id, mint)` (M3-01's recording step re-runs safely). */
export async function upsertDeadRecords(
  db: AnyDb,
  scanId: string,
  items: readonly DeadMarketRecord[],
): Promise<void> {
  if (items.length === 0) return;
  await db
    .insert(deadRecords)
    .values(items.map((r) => ({ scanId, ...r })))
    .onConflictDoUpdate({
      target: [deadRecords.scanId, deadRecords.mint],
      set: {
        lastTradeAt: sql`excluded.last_trade_at`,
        lastTradeUsd: sql`excluded.last_trade_usd`,
        lastTradePriceUsd: sql`excluded.last_trade_price_usd`,
        lastTradePriceSource: sql`excluded.last_trade_price_source`,
        liquiditySeries: sql`excluded.liquidity_series`,
        reserveUsdNow: sql`excluded.reserve_usd_now`,
        poolStatus: sql`excluded.pool_status`,
        topHolderShare: sql`excluded.top_holder_share`,
        securityFlags: sql`excluded.security_flags`,
        deadRule: sql`excluded.dead_rule`,
        recordCoverage: sql`excluded.record_coverage`,
        receiptIds: sql`excluded.receipt_ids`,
        factReceipts: sql`excluded.fact_receipts`,
      },
    });
}

/** Every mint the scan's wallet moved, spam events left out (M3-01: the mints the recording step looks at). */
export async function listRecordMints(db: AnyDb, scanId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ mint: legs.mint })
    .from(legs)
    .innerJoin(events, eq(legs.eventId, events.id))
    .where(and(eq(events.scanId, scanId), ne(events.kind, "spam"), ne(events.kind, "failed_tx")))
    .orderBy(asc(legs.mint));
  return rows.map((r) => r.mint);
}

/** The scan's dead-market records, by mint. */
export async function listDeadRecords(db: AnyDb, scanId: string): Promise<DeadRecordRow[]> {
  return db.select().from(deadRecords).where(eq(deadRecords.scanId, scanId)).orderBy(asc(deadRecords.mint));
}
