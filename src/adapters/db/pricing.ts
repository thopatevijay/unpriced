import { sql } from "drizzle-orm";
import { priceAssignments } from "@/db/schema";
import type { PriceAssignment } from "@/core/pricing/types";
import type { AnyDb } from "./types";

export type LegPriceAssignment = PriceAssignment & { legId: number };

/** Inserts assignments; a second assignment for the same leg fails (primary key on `leg_id`). */
export async function insertPriceAssignments(db: AnyDb, items: readonly LegPriceAssignment[]): Promise<void> {
  if (items.length === 0) return;
  await db.insert(priceAssignments).values(items.map(toRow));
}

/** Upserts on `leg_id` (one assignment per leg), so a re-run pricing step replaces its own result. */
export async function upsertPriceAssignments(db: AnyDb, items: readonly LegPriceAssignment[]): Promise<void> {
  if (items.length === 0) return;
  await db
    .insert(priceAssignments)
    .values(items.map(toRow))
    .onConflictDoUpdate({
      target: priceAssignments.legId,
      set: {
        usdUnitPrice: sql`excluded.usd_unit_price`,
        tier: sql`excluded.tier`,
        receiptId: sql`excluded.receipt_id`,
        reason: sql`excluded.reason`,
      },
    });
}

function toRow(a: LegPriceAssignment) {
  return {
    legId: a.legId,
    usdUnitPrice: a.usdUnitPrice,
    tier: a.tier,
    receiptId: a.receiptId,
    reason: a.reason,
  };
}
