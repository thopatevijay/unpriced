import { and, eq, gt, notInArray, sql } from "drizzle-orm";
import { scans, type NewScanRow, type ScanRow } from "@/db/schema";
import type { Scan, ScanStatus } from "@/core/scans/types";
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

/** The unexpired scan holding `dedupeKey`, if any (a failed scan has released its key). */
export async function findLiveScanByDedupeKey(db: AnyDb, dedupeKey: string): Promise<Scan | undefined> {
  const [row] = await db
    .select()
    .from(scans)
    .where(and(eq(scans.dedupeKey, dedupeKey), gt(scans.expiresAt, sql`now()`)))
    .limit(1);
  return row ? toScan(row) : undefined;
}

/** Frees the dedupe key of an expired scan so a new scan can take it. Returns true if one was freed. */
export async function releaseExpiredDedupeKey(db: AnyDb, dedupeKey: string): Promise<boolean> {
  const rows = await db
    .update(scans)
    .set({ dedupeKey: null, updatedAt: sql`now()` })
    .where(and(eq(scans.dedupeKey, dedupeKey), sql`${scans.expiresAt} <= now()`))
    .returning({ id: scans.id });
  return rows.length > 0;
}

export interface AdvanceScan {
  id: string;
  /** The status and step count the caller read; the update applies only if both are unchanged. */
  from: ScanStatus;
  fromStepCount: number;
  to: ScanStatus;
  /** Counts one more Workflow step against the per-scan ceiling. */
  countStep: boolean;
}

/**
 * Moves a scan to `to` and bumps its counters in ONE conditional UPDATE (one statement is one
 * transaction, which neon-http supports). Returns the new scan, or undefined when another writer got
 * there first (status or step count changed since the caller read them). Legality is the caller's
 * check (`assertTransition`), so this stays a compare-and-set.
 */
export async function advanceScan(db: AnyDb, a: AdvanceScan): Promise<Scan | undefined> {
  const [row] = await db
    .update(scans)
    .set({
      status: a.to,
      stepCount: a.countStep ? sql`${scans.stepCount} + 1` : a.fromStepCount,
      updatedAt: sql`now()`,
    })
    .where(and(eq(scans.id, a.id), eq(scans.status, a.from), eq(scans.stepCount, a.fromStepCount)))
    .returning();
  return row ? toScan(row) : undefined;
}

/**
 * Marks a non-terminal scan `failed` with `errorCode` and releases its dedupe key, so a same-day retry
 * of the same wallet can start a new scan (M1-01 handoff). A complete or already-failed scan is left alone.
 */
export async function failScan(db: AnyDb, id: string, errorCode: string): Promise<Scan | undefined> {
  const [row] = await db
    .update(scans)
    .set({ status: "failed", errorCode, dedupeKey: null, updatedAt: sql`now()` })
    .where(and(eq(scans.id, id), notInArray(scans.status, ["complete", "failed"])))
    .returning();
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
