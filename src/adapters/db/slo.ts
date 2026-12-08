import { gte } from "drizzle-orm";
import type { SloScan } from "@/core/scans/slo";
import { scans } from "@/db/schema";
import type { AnyDb } from "./types";

/**
 * The scans created since `since`, reduced to what the SLO reads (M4-08): status, transaction count, duration.
 * No id and no wallet leave this function. The SQL is the one in docs/evidence/slo.md.
 */
export async function loadSloScans(db: AnyDb, since: Date): Promise<SloScan[]> {
  return db
    .select({ status: scans.status, txTotal: scans.txTotal, durationMs: scans.durationMs })
    .from(scans)
    .where(gte(scans.createdAt, since));
}
