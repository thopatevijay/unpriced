import { and, eq, min, ne, sql } from "drizzle-orm";
import { events, scans } from "@/db/schema";
import type { CoverageDecision } from "@/core/ledger/coverage";
import type { ReadPhase, WalletEvent } from "@/core/ledger/types";
import type { HistoryCoverage } from "@/core/scans/types";
import type { AnyDb } from "./types";

// History-read checkpoint (M1-03). Every write is ONE statement, so it is atomic on neon-http (no
// interactive transactions) and node-postgres alike: a page's events, legs, cursor and counters land
// together or not at all, and a step killed mid-chunk resumes from the last committed page.

export interface ReadState {
  wallet: string;
  phase: ReadPhase;
  cursor: string | null;
  floor: string | null;
  ceiling: string | null;
  txTotal: number;
  txRead: number;
  historyCoverage: HistoryCoverage | null;
  historyCoverageReason: string | null;
}

export async function getReadState(db: AnyDb, scanId: string): Promise<ReadState | undefined> {
  const [row] = await db
    .select({
      wallet: scans.wallet,
      phase: scans.readPhase,
      cursor: scans.readCursor,
      floor: scans.readFloor,
      ceiling: scans.readCeiling,
      txTotal: scans.txTotal,
      txRead: scans.txRead,
      historyCoverage: scans.historyCoverage,
      historyCoverageReason: scans.historyCoverageReason,
    })
    .from(scans)
    .where(eq(scans.id, scanId))
    .limit(1);
  return row;
}

export interface PreflightResult {
  total: number;
  floor: string | null;
  ceiling: string | null;
  /** Set when the pre-flight count exceeded the cap. */
  truncatedReason: string | null;
  credits: number;
}

/** Records the pre-flight and moves the read to `reading`. False if another writer already did. */
export async function savePreflight(db: AnyDb, scanId: string, p: PreflightResult): Promise<boolean> {
  const rows = await db
    .update(scans)
    .set({
      readPhase: "reading",
      txTotal: p.total,
      readFloor: p.floor,
      readCeiling: p.ceiling,
      heliusCredits: sql`${scans.heliusCredits} + ${p.credits}`,
      ...(p.truncatedReason ? { historyCoverage: "truncated" as const, historyCoverageReason: p.truncatedReason } : {}),
      updatedAt: sql`now()`,
    })
    .where(and(eq(scans.id, scanId), eq(scans.readPhase, "preflight")))
    .returning({ id: scans.id });
  return rows.length > 0;
}

/** Ends the read with its coverage (the scan keeps whatever events were stored). */
export async function finishRead(db: AnyDb, scanId: string, decision: CoverageDecision, credits = 0): Promise<boolean> {
  const rows = await db
    .update(scans)
    .set({
      readPhase: "done",
      historyCoverage: decision.coverage,
      historyCoverageReason: decision.reason,
      heliusCredits: sql`${scans.heliusCredits} + ${credits}`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(scans.id, scanId), ne(scans.readPhase, "done")))
    .returning({ id: scans.id });
  return rows.length > 0;
}

/** Oldest stored slot of the scan, or null with no events. */
export async function minEventSlot(db: AnyDb, scanId: string): Promise<number | null> {
  const [row] = await db.select({ slot: min(events.slot) }).from(events).where(eq(events.scanId, scanId));
  return row?.slot ?? null;
}

export interface ReadPageCommit {
  scanId: string;
  /** The cursor the page was read FROM: the commit applies only if the scan still holds it. */
  prevCursor: string | null;
  nextCursor: string | null;
  events: readonly WalletEvent[];
  credits: number;
  /** Set on the last page: the read ends with this coverage. */
  finish: CoverageDecision | null;
}

export interface ReadPageResult {
  events: number;
  legs: number;
  txRead: number;
}

/**
 * Commits one page in ONE statement: upsert events and legs, advance the cursor, add tx_read and
 * credits, and (last page) set the coverage. Guarded by compare-and-set on the cursor: returns null
 * and writes nothing when another writer already committed this page.
 */
export async function commitReadPage(db: AnyDb, c: ReadPageCommit): Promise<ReadPageResult | null> {
  const unique = [...new Map(c.events.map((e) => [`${e.signature}:${e.ixIndex}`, e])).values()];
  const eventsJson = JSON.stringify(
    unique.map((e) => ({
      signature: e.signature,
      ix_index: e.ixIndex,
      slot: e.slot,
      block_time: e.blockTime.toISOString(),
      kind: e.kind,
      notes: e.notes,
    })),
  );
  const legsJson = JSON.stringify(
    unique.flatMap((e) =>
      e.legs.map((l) => ({
        signature: e.signature,
        ix_index: e.ixIndex,
        n: l.n,
        mint: l.mint,
        raw_amount: l.rawAmount,
        decimals: l.decimals,
        direction: l.direction,
        ui_multiplier: l.uiMultiplier,
        role: l.role,
      })),
    ),
  );
  const phase: ReadPhase = c.finish ? "done" : "reading";
  const coverage = c.finish?.coverage ?? null;
  const reason = c.finish?.reason ?? null;
  const result = await db.execute(sql`
    WITH guard AS (
      SELECT id FROM scans
      WHERE id = ${c.scanId}::text AND read_phase = 'reading' AND read_cursor IS NOT DISTINCT FROM ${c.prevCursor}::text
      FOR UPDATE
    ),
    ev AS (
      INSERT INTO events (scan_id, signature, ix_index, slot, block_time, kind, notes)
      SELECT g.id, x.signature, x.ix_index, x.slot, x.block_time, x.kind::event_kind, x.notes
      FROM jsonb_to_recordset(${eventsJson}::jsonb)
        AS x(signature text, ix_index int, slot bigint, block_time timestamptz, kind text, notes jsonb)
      CROSS JOIN guard g
      ON CONFLICT (scan_id, signature, ix_index) DO UPDATE
        SET slot = excluded.slot, block_time = excluded.block_time, kind = excluded.kind, notes = excluded.notes
      RETURNING id, signature, ix_index
    ),
    lg AS (
      INSERT INTO legs (event_id, n, mint, raw_amount, decimals, direction, ui_multiplier, role)
      SELECT ev.id, y.n, y.mint, y.raw_amount::numeric, y.decimals, y.direction::leg_direction,
             y.ui_multiplier::numeric, y.role::leg_role
      FROM jsonb_to_recordset(${legsJson}::jsonb)
        AS y(signature text, ix_index int, n int, mint text, raw_amount text, decimals smallint,
             direction text, ui_multiplier text, role text)
      JOIN ev ON ev.signature = y.signature AND ev.ix_index = y.ix_index
      ON CONFLICT (event_id, n) DO UPDATE
        SET mint = excluded.mint, raw_amount = excluded.raw_amount, decimals = excluded.decimals,
            direction = excluded.direction, ui_multiplier = excluded.ui_multiplier, role = excluded.role
      RETURNING 1
    ),
    upd AS (
      UPDATE scans s SET
        read_cursor = ${c.nextCursor}::text,
        read_phase = ${phase}::text,
        tx_read = s.tx_read + ${new Set(unique.map((e) => e.signature)).size}::int,
        helius_credits = s.helius_credits + ${c.credits}::int,
        history_coverage = COALESCE(${coverage}::history_coverage, s.history_coverage),
        history_coverage_reason = CASE WHEN ${coverage}::text IS NULL THEN s.history_coverage_reason ELSE ${reason}::text END,
        updated_at = now()
      FROM guard g WHERE s.id = g.id
      RETURNING s.tx_read
    )
    SELECT (SELECT count(*) FROM ev)::int AS events, (SELECT count(*) FROM lg)::int AS legs,
           (SELECT tx_read FROM upd) AS tx_read
  `);
  const [row] = (result as unknown as { rows: { events: number; legs: number; tx_read: number | null }[] }).rows;
  if (!row || row.tx_read === null) return null;
  return { events: Number(row.events), legs: Number(row.legs), txRead: Number(row.tx_read) };
}
