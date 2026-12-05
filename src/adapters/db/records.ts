import { sql } from "drizzle-orm";
import { deadRecords } from "@/db/schema";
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
        liquiditySeries: sql`excluded.liquidity_series`,
        reserveUsdNow: sql`excluded.reserve_usd_now`,
        poolStatus: sql`excluded.pool_status`,
        topHolderShare: sql`excluded.top_holder_share`,
        securityFlags: sql`excluded.security_flags`,
        deadRule: sql`excluded.dead_rule`,
        recordCoverage: sql`excluded.record_coverage`,
        receiptIds: sql`excluded.receipt_ids`,
      },
    });
}
