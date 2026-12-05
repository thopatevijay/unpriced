import { sql } from "drizzle-orm";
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
