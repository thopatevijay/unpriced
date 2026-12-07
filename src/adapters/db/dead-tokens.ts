// The dead-token read model (M3-02, docs/design/screens/dead-tokens.md): a scan's dead-market records (only rows
// whose rule fired), the receipts behind one record's facts, and how much of each token the wallet held at its last
// trade (from the scan's own ledger: Helius history). Read-only; no outbound call.
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { deadRecords, type DeadRecordRow } from "@/db/schema";
import type { Scan } from "@/core/scans/types";
import { getReceipts, type StoredReceipt } from "./fix-list";
import { rowsOf } from "./fx";
import { getScan } from "./scans";
import type { AnyDb } from "./types";

/** The wallet's net amount of a token at its last trade: raw u64 sum of `in` minus `out` legs, as a decimal string. */
export interface HeldAmount {
  /** Signed: negative only when the read history is incomplete (an `out` whose `in` was never read). */
  raw: string;
  decimals: number;
}

export interface DeadTokenList {
  scan: Scan;
  records: DeadRecordRow[];
  held: Map<string, HeldAmount>;
}

export interface DeadTokenRecord {
  scan: Scan;
  record: DeadRecordRow;
  receipts: StoredReceipt[];
  held: HeldAmount | null;
}

interface HeldRow {
  mint: string;
  raw: string;
  decimals: number;
}

/** Net held amount per mint up to each record's last trade (non-spam, non-failed events; every leg role). */
async function heldAtLastTrade(db: AnyDb, scanId: string, mint?: string): Promise<Map<string, HeldAmount>> {
  const result = await db.execute(sql`
    SELECT l.mint, SUM(CASE WHEN l.direction = 'in' THEN l.raw_amount ELSE -l.raw_amount END)::text AS raw,
           MAX(l.decimals)::int AS decimals
    FROM dead_records d
    JOIN events e ON e.scan_id = d.scan_id AND e.block_time <= d.last_trade_at
    JOIN legs l ON l.event_id = e.id AND l.mint = d.mint
    WHERE d.scan_id = ${scanId}::text AND d.dead_rule IS NOT NULL AND e.kind NOT IN ('spam', 'failed_tx')
      ${mint === undefined ? sql`` : sql`AND d.mint = ${mint}::text`}
    GROUP BY l.mint`);
  return new Map(rowsOf<HeldRow>(result).map((r) => [r.mint, { raw: r.raw, decimals: r.decimals }]));
}

/** The scan and its dead tokens (`dead_rule` set), by mint; undefined for an unknown scan. */
export async function loadDeadTokens(db: AnyDb, scanId: string): Promise<DeadTokenList | undefined> {
  const scan = await getScan(db, scanId);
  if (!scan) return undefined;
  const [records, held] = await Promise.all([
    db
      .select()
      .from(deadRecords)
      .where(and(eq(deadRecords.scanId, scanId), isNotNull(deadRecords.deadRule)))
      .orderBy(asc(deadRecords.lastTradeAt), asc(deadRecords.mint)),
    heldAtLastTrade(db, scanId),
  ]);
  return { scan, records, held };
}

/** One dead token's record with the receipts behind its facts; `record` undefined when the scan has none for `mint`. */
export async function loadDeadRecord(
  db: AnyDb,
  scanId: string,
  mint: string,
): Promise<{ scan: Scan; found?: DeadTokenRecord } | undefined> {
  const scan = await getScan(db, scanId);
  if (!scan) return undefined;
  const [record] = await db
    .select()
    .from(deadRecords)
    .where(and(eq(deadRecords.scanId, scanId), eq(deadRecords.mint, mint), isNotNull(deadRecords.deadRule)))
    .limit(1);
  if (!record) return { scan };
  const [receipts, held] = await Promise.all([getReceipts(db, record.receiptIds), heldAtLastTrade(db, scanId, mint)]);
  return { scan, found: { scan, record, receipts, held: held.get(mint) ?? null } };
}
