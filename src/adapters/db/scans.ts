import { eq } from "drizzle-orm";
import { scans, type NewScanRow, type ScanRow } from "@/db/schema";
import type { Scan } from "@/core/scans/types";
import type { AnyDb } from "./types";

/** Inserts a new scan. `id` is supplied by the caller (M1-02 generates it); defaults fill the rest. */
export async function insertScan(db: AnyDb, values: NewScanRow): Promise<Scan> {
  const [row] = await db.insert(scans).values(values).returning();
  if (!row) throw new Error("insertScan: no row returned");
  return toScan(row);
}

export async function getScan(db: AnyDb, id: string): Promise<Scan | undefined> {
  const [row] = await db.select().from(scans).where(eq(scans.id, id)).limit(1);
  return row ? toScan(row) : undefined;
}

export function toScan(row: ScanRow): Scan {
  return {
    id: row.id,
    wallet: row.wallet,
    status: row.status,
    historyCoverage: row.historyCoverage,
    historyCoverageReason: row.historyCoverageReason,
    pricingCoverage: row.pricingCoverage,
    counters: {
      txTotal: row.txTotal,
      txRead: row.txRead,
      legsPriced: row.legsPriced,
      cgCalls: row.cgCalls,
      heliusCredits: row.heliusCredits,
      stepCount: row.stepCount,
    },
    dedupeKey: row.dedupeKey,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
    errorCode: row.errorCode,
  };
}
