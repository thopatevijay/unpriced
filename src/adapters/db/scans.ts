import { and, desc, eq, gt, inArray, notInArray, sql } from "drizzle-orm";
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

/**
 * The wallet's newest finished (`complete`/`partial`) scan created after `since`, if any (M4-05's 24 h scan cache).
 * The matched-rows hash is always empty today (Koinly rows never reach the server), so the wallet alone matches.
 */
export async function findCachedScan(db: AnyDb, wallet: string, since: Date): Promise<Scan | undefined> {
  const [row] = await db
    .select()
    .from(scans)
    .where(and(eq(scans.wallet, wallet), inArray(scans.status, ["complete", "partial"]), gt(scans.createdAt, since)))
    .orderBy(desc(scans.createdAt))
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

/** M4-08: ms since the scan was created, computed by Postgres in the same UPDATE as the state change. */
const DURATION_MS = sql<number>`round(extract(epoch from (now() - ${scans.createdAt})) * 1000)::integer`;

/**
 * A waiting spell (M4-08) starts at the first park and lasts while the scan only goes back to `pricing` to retry;
 * `endWaitingSpell` closes it once a price chunk runs without parking. Any other state ends it.
 */
function waitingSinceAfter(to: ScanStatus) {
  if (to === "waiting_for_data") return sql`coalesce(${scans.waitingSince}, now())`;
  if (to === "pricing") return sql`${scans.waitingSince}`;
  return null;
}

/** Ends a scan's waiting spell (M4-08): a price chunk ran without parking. */
export async function endWaitingSpell(db: AnyDb, id: string): Promise<void> {
  await db.update(scans).set({ waitingSince: null }).where(and(eq(scans.id, id), sql`${scans.waitingSince} IS NOT NULL`));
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
      durationMs: DURATION_MS,
      waitingSince: waitingSinceAfter(a.to),
    })
    .where(and(eq(scans.id, a.id), eq(scans.status, a.from), eq(scans.stepCount, a.fromStepCount)))
    .returning();
  return row ? toScan(row) : undefined;
}

/**
 * Marks a non-terminal scan `failed` with `errorCode` and releases its dedupe key, so a same-day retry
 * of the same wallet can start a new scan (M1-01 handoff). A finished (complete, partial) or already-failed scan is left alone.
 */
export async function failScan(db: AnyDb, id: string, errorCode: string): Promise<Scan | undefined> {
  const [row] = await db
    .update(scans)
    .set({ status: "failed", errorCode, dedupeKey: null, updatedAt: sql`now()`, durationMs: DURATION_MS, waitingSince: null })
    .where(and(eq(scans.id, id), notInArray(scans.status, ["complete", "partial", "failed"])))
    .returning();
  return row ? toScan(row) : undefined;
}

/**
 * Spends one CoinGecko call from the scan's cap (M2-02): `cg_calls + 1` only while it stays ≤ `cap`,
 * in one atomic UPDATE, so parallel calls of one scan can never overspend. Returns the new count, or
 * null when the cap is reached or the scan does not exist.
 */
export async function spendCgCall(db: AnyDb, id: string, cap: number): Promise<number | null> {
  const [row] = await db
    .update(scans)
    .set({ cgCalls: sql`${scans.cgCalls} + 1`, updatedAt: sql`now()` })
    .where(and(eq(scans.id, id), sql`${scans.cgCalls} + 1 <= ${cap}`))
    .returning({ cgCalls: scans.cgCalls });
  return row ? row.cgCalls : null;
}

/** Counts `n` CoinGecko answers served from the normalised caches at 0 calls (M4-05, `counters.cgCacheHits`). */
export async function addCgCacheHits(db: AnyDb, id: string, n: number): Promise<void> {
  if (!(n > 0)) return;
  await db.update(scans).set({ cgCacheHits: sql`${scans.cgCacheHits} + ${n}` }).where(eq(scans.id, id));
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
      cgCacheHits: row.cgCacheHits,
      heliusCredits: row.heliusCredits,
      stepCount: row.stepCount,
    },
    dedupeKey: row.dedupeKey,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
    errorCode: row.errorCode,
    durationMs: row.durationMs,
    waitingSince: row.waitingSince,
  };
}
