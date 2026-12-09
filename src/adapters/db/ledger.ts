import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { events, legs } from "@/db/schema";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import type { AnyDb } from "./types";

export interface EventKey {
  id: number;
  signature: string;
  ixIndex: number;
}

/**
 * Upserts events on their natural key `(scan_id, signature, ix_index)`, so a re-run step leaves one
 * row per event. Legs are written separately with `upsertLegs`. Returns the event ids.
 */
export async function upsertEvents(
  db: AnyDb,
  scanId: string,
  items: readonly Omit<WalletEvent, "legs">[],
): Promise<EventKey[]> {
  if (items.length === 0) return [];
  return db
    .insert(events)
    .values(
      items.map((e) => ({
        scanId,
        signature: e.signature,
        ixIndex: e.ixIndex,
        slot: e.slot,
        blockTime: e.blockTime,
        kind: e.kind,
        notes: e.notes,
      })),
    )
    .onConflictDoUpdate({
      target: [events.scanId, events.signature, events.ixIndex],
      set: {
        slot: sql`excluded.slot`,
        blockTime: sql`excluded.block_time`,
        kind: sql`excluded.kind`,
        notes: sql`excluded.notes`,
      },
    })
    .returning({ id: events.id, signature: events.signature, ixIndex: events.ixIndex });
}

/** Upserts an event's legs on `(event_id, n)`. Returns the leg ids in input order. */
export async function upsertLegs(db: AnyDb, eventId: number, items: readonly Leg[]): Promise<number[]> {
  if (items.length === 0) return [];
  const rows = await db
    .insert(legs)
    .values(items.map((l) => ({ eventId, ...l })))
    .onConflictDoUpdate({
      target: [legs.eventId, legs.n],
      set: {
        mint: sql`excluded.mint`,
        rawAmount: sql`excluded.raw_amount`,
        decimals: sql`excluded.decimals`,
        direction: sql`excluded.direction`,
        uiMultiplier: sql`excluded.ui_multiplier`,
        role: sql`excluded.role`,
      },
    })
    .returning({ id: legs.id, n: legs.n });
  const byN = new Map(rows.map((r) => [r.n, r.id]));
  return items.map((l) => {
    const id = byN.get(l.n);
    if (id === undefined) throw new Error(`upsertLegs: no id returned for leg ${l.n}`);
    return id;
  });
}

export interface EventPageCursor {
  blockTime: Date;
  signature: string;
  ixIndex: number;
}

/**
 * One page of a scan's events with their legs, oldest first, keyset-paginated on
 * (block_time, signature, ix_index): stable under concurrent inserts, no offset scans.
 * Returns up to `limit + 1` events so the caller knows whether another page exists.
 */
export async function listEventsPage(
  db: AnyDb,
  scanId: string,
  after: EventPageCursor | null,
  limit: number,
): Promise<WalletEvent[]> {
  const keyset = after
    ? sql`(${events.blockTime}, ${events.signature}, ${events.ixIndex}) > (${after.blockTime.toISOString()}::timestamptz, ${after.signature}::text, ${after.ixIndex}::int)`
    : undefined;
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.scanId, scanId), keyset))
    .orderBy(asc(events.blockTime), asc(events.signature), asc(events.ixIndex))
    .limit(limit + 1);
  if (rows.length === 0) return [];
  const legRows = await db
    .select()
    .from(legs)
    .where(inArray(legs.eventId, rows.map((r) => r.id)))
    .orderBy(asc(legs.eventId), asc(legs.n));
  const byEvent = new Map<number, Leg[]>();
  for (const l of legRows) {
    const list = byEvent.get(l.eventId) ?? [];
    list.push({
      n: l.n,
      mint: l.mint,
      rawAmount: l.rawAmount,
      decimals: l.decimals,
      direction: l.direction,
      uiMultiplier: l.uiMultiplier,
      role: l.role,
    });
    byEvent.set(l.eventId, list);
  }
  return rows.map((r) => ({
    signature: r.signature,
    ixIndex: r.ixIndex,
    slot: r.slot,
    blockTime: r.blockTime,
    kind: r.kind,
    notes: r.notes ?? null,
    legs: byEvent.get(r.id) ?? [],
  }));
}

/** Token movements (legs) the scan read: the denominator of "Token movements priced {priced} of {total}". */
export async function countScanLegs(db: AnyDb, scanId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(legs)
    .innerJoin(events, eq(legs.eventId, events.id))
    .where(eq(events.scanId, scanId));
  return row?.n ?? 0;
}

/** Distinct transactions this scan stored below `slot` (M1-05: the size of a `pre_2022_gap`). */
export async function countTransactionsBeforeSlot(db: AnyDb, scanId: string, slot: number): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(DISTINCT ${events.signature})::int` })
    .from(events)
    .where(and(eq(events.scanId, scanId), sql`${events.slot} < ${slot}`));
  return row?.n ?? 0;
}
