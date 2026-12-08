import { sql } from "drizzle-orm";
import { MARKET_NETWORK } from "@/core/market/types";
import { rowsOf } from "./fx";
import type { AnyDb } from "./types";

// 30-day retention (M4-04, docs/architecture.md, docs/security.md). Deletes scans past `expires_at` with every row
// that belongs to them: events, legs, price assignments, scan market requests, dead records, and the receipts only
// they used. Each batch is ONE statement, so it is atomic on neon-http as on node-postgres (the M1-03 pattern).
//
// Kept: the shared caches (`ohlc_cache`, `ohlc_cache_windows`, `trade_price_cache`, `fx_hourly`) and `rate_buckets`,
// and every receipt something that survives still points at: a live scan's assignment (column or receipt detail),
// dead record or market request, or a cache row. Receipts are shared by natural key, so a receipt goes only when the
// last row that cites it goes. Wallet-trade receipts embed the wallet in their endpoint; they go with the wallet's
// last scan even when no row cites them (an empty window prices nothing).
// The demo scan (M4-05) is never deleted: it carries `retention_exempt` and `expires_at` 9999-12-31, and either one
// alone keeps it.

/** Scans per batch: one statement each. */
export const RETENTION_BATCH = 50;

export interface RetentionCounts {
  scans: number;
  events: number;
  legs: number;
  priceAssignments: number;
  marketRequests: number;
  deadRecords: number;
  receipts: number;
}

// Receipt ids cited inside a JSONB value: any `receiptId` number and any `receiptIds` array, at any depth.
const CITED = (col: string) => sql.raw(`
  SELECT (j #>> '{}')::bigint AS id FROM jsonb_path_query(${col}, 'lax $.**.receiptId ? (@.type() == "number")') j
  UNION ALL
  SELECT (j #>> '{}')::bigint FROM jsonb_path_query(${col}, 'lax $.**.receiptIds[*] ? (@.type() == "number")') j`);

/** Deletes up to `limit` scans that expired at or before `now`, with their rows. Returns what was deleted. */
export async function deleteExpiredScanBatch(db: AnyDb, now: Date, limit = RETENTION_BATCH): Promise<RetentionCounts> {
  const result = await db.execute(sql`
    WITH doomed AS (
      SELECT id, wallet FROM scans WHERE expires_at <= ${now.toISOString()}::timestamptz AND NOT retention_exempt
      ORDER BY expires_at, id LIMIT ${limit} FOR UPDATE SKIP LOCKED
    ),
    d_events AS (SELECT id FROM events WHERE scan_id IN (SELECT id FROM doomed)),
    d_legs AS (SELECT id FROM legs WHERE event_id IN (SELECT id FROM d_events)),
    d_pa AS (SELECT leg_id, receipt_id, receipt_detail FROM price_assignments WHERE leg_id IN (SELECT id FROM d_legs)),
    d_dead AS (SELECT receipt_ids, fact_receipts FROM dead_records WHERE scan_id IN (SELECT id FROM doomed)),
    d_smr AS (SELECT result FROM scan_market_requests WHERE scan_id IN (SELECT id FROM doomed)),
    gone_wallets AS (
      SELECT DISTINCT wallet FROM doomed d
      WHERE NOT EXISTS (SELECT 1 FROM scans s WHERE s.wallet = d.wallet AND s.id NOT IN (SELECT id FROM doomed))
    ),
    candidates AS (
      SELECT receipt_id AS id FROM d_pa WHERE receipt_id IS NOT NULL
      UNION SELECT c.id FROM d_pa, LATERAL (${CITED("d_pa.receipt_detail")}) c WHERE d_pa.receipt_detail IS NOT NULL
      UNION SELECT (j #>> '{}')::bigint FROM d_dead, jsonb_path_query(d_dead.receipt_ids, 'lax $[*]') j
      UNION SELECT (j #>> '{}')::bigint FROM d_dead, jsonb_path_query(d_dead.fact_receipts, 'lax $.*[*]') j
      UNION SELECT c.id FROM d_smr, LATERAL (${CITED("d_smr.result")}) c
      UNION SELECT r.id FROM receipts r JOIN gone_wallets w
        ON r.endpoint = ${`/onchain/networks/${MARKET_NETWORK}/wallets/`} || w.wallet || '/trades'
    ),
    kept AS (
      SELECT receipt_id AS id FROM price_assignments
        WHERE receipt_id IS NOT NULL AND leg_id NOT IN (SELECT id FROM d_legs)
      UNION SELECT c.id FROM price_assignments pa, LATERAL (${CITED("pa.receipt_detail")}) c
        WHERE pa.receipt_detail IS NOT NULL AND pa.leg_id NOT IN (SELECT id FROM d_legs)
      UNION SELECT (j #>> '{}')::bigint FROM dead_records dr, jsonb_path_query(dr.receipt_ids, 'lax $[*]') j
        WHERE dr.scan_id NOT IN (SELECT id FROM doomed)
      UNION SELECT (j #>> '{}')::bigint FROM dead_records dr, jsonb_path_query(dr.fact_receipts, 'lax $.*[*]') j
        WHERE dr.scan_id NOT IN (SELECT id FROM doomed)
      UNION SELECT c.id FROM scan_market_requests m, LATERAL (${CITED("m.result")}) c
        WHERE m.scan_id NOT IN (SELECT id FROM doomed)
      UNION SELECT receipt_id FROM ohlc_cache_windows
      UNION SELECT receipt_id FROM trade_price_cache WHERE receipt_id IS NOT NULL
    ),
    -- Assignments are deleted here, not only by the scan's cascade, so no receipt below is still cited by one.
    del_pa AS (DELETE FROM price_assignments WHERE leg_id IN (SELECT leg_id FROM d_pa) RETURNING 1),
    del_scans AS (DELETE FROM scans WHERE id IN (SELECT id FROM doomed) RETURNING 1),
    del_receipts AS (
      DELETE FROM receipts WHERE id IN (SELECT id FROM candidates EXCEPT SELECT id FROM kept) RETURNING 1
    )
    SELECT
      (SELECT count(*) FROM del_scans)::int AS scans,
      (SELECT count(*) FROM d_events)::int AS events,
      (SELECT count(*) FROM d_legs)::int AS legs,
      (SELECT count(*) FROM del_pa)::int AS "priceAssignments",
      (SELECT count(*) FROM d_smr)::int AS "marketRequests",
      (SELECT count(*) FROM d_dead)::int AS "deadRecords",
      (SELECT count(*) FROM del_receipts)::int AS receipts
  `);
  const [row] = rowsOf<RetentionCounts>(result);
  if (!row) throw new Error("retention: the batch statement returned no row");
  return row;
}

const zero = (): RetentionCounts => ({ scans: 0, events: 0, legs: 0, priceAssignments: 0, marketRequests: 0, deadRecords: 0, receipts: 0 });

/**
 * Runs batches until one deletes fewer than `limit` scans or `maxBatches` ran (the next day's run picks up the
 * rest). Returns the summed counts and the number of batches.
 */
export async function deleteExpiredScans(db: AnyDb, now: Date, opts: { limit?: number; maxBatches?: number } = {}): Promise<RetentionCounts & { batches: number }> {
  const limit = opts.limit ?? RETENTION_BATCH;
  const maxBatches = opts.maxBatches ?? 40;
  const total = zero();
  let batches = 0;
  while (batches < maxBatches) {
    const c = await deleteExpiredScanBatch(db, now, limit);
    batches += 1;
    for (const k of Object.keys(total) as (keyof RetentionCounts)[]) total[k] += c[k];
    if (c.scans < limit) break;
  }
  return { ...total, batches };
}
