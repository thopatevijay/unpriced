import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { events, legs, priceAssignments, scanMarketRequests, scans } from "@/db/schema";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import type { PoolTrade, SourcedCandle, TokenPool, TokenPrice, WalletTrade } from "@/core/market/types";
import type { MarketPayload, MarketResult } from "@/core/pricing/market-results";
import type { MarketRequest } from "@/core/pricing/plan-requests";
import type { CoinPricePoint, PriceAssignment, PriceReceipt } from "@/core/pricing/types";
import type { HistoryCoverage, PricePhase, PricingCoverage } from "@/core/scans/types";
import type { AnyDb } from "./types";

// Pricing checkpoint (M2-06). Like the read (M1-03), every write is ONE statement, so it is atomic on neon-http
// and node-postgres alike: a request's stored result, a chunk of assignments with its counters and cursor, and
// each phase change land whole or not at all. A killed price step resumes from what is stored.

export interface PriceState {
  wallet: string;
  phase: PricePhase;
  cursor: number | null;
  stop: string | null;
  historyCoverage: HistoryCoverage | null;
}

export async function getPriceState(db: AnyDb, scanId: string): Promise<PriceState | undefined> {
  const [row] = await db
    .select({ wallet: scans.wallet, phase: scans.pricePhase, cursor: scans.priceCursor, stop: scans.priceStop, historyCoverage: scans.historyCoverage })
    .from(scans)
    .where(eq(scans.id, scanId))
    .limit(1);
  return row;
}

export type StoredLeg = Leg & { id: number };
export type StoredEvent = Omit<WalletEvent, "legs"> & { id: number; legs: StoredLeg[] };

/** Every event of the scan with its legs, by event id (the assignment cursor's order). */
export async function listScanEvents(db: AnyDb, scanId: string): Promise<StoredEvent[]> {
  const rows = await db.select().from(events).where(eq(events.scanId, scanId)).orderBy(asc(events.id));
  if (rows.length === 0) return [];
  const legRows = await db
    .select()
    .from(legs)
    .innerJoin(events, eq(legs.eventId, events.id))
    .where(eq(events.scanId, scanId))
    .orderBy(asc(legs.eventId), asc(legs.n));
  const byEvent = new Map<number, StoredLeg[]>();
  for (const { legs: l } of legRows) {
    const leg: StoredLeg = { id: l.id, n: l.n, mint: l.mint, rawAmount: l.rawAmount, decimals: l.decimals, direction: l.direction, uiMultiplier: l.uiMultiplier, role: l.role };
    byEvent.set(l.eventId, [...(byEvent.get(l.eventId) ?? []), leg]);
  }
  return rows.map((r) => ({
    id: r.id, signature: r.signature, ixIndex: r.ixIndex, slot: r.slot, blockTime: r.blockTime, kind: r.kind, notes: r.notes ?? null,
    legs: byEvent.get(r.id) ?? [],
  }));
}

// ---- Stored request results. JSON has no Date: these revive the date fields of each payload kind.
const date = (v: unknown): Date => new Date(String(v));
const maybeDate = (v: unknown): Date | null => (v === null || v === undefined ? null : date(v));
type Obj = Record<string, unknown>;

function revive(payload: Obj): MarketPayload {
  const list = (k: string): Obj[] => (Array.isArray(payload[k]) ? (payload[k] as Obj[]) : []);
  switch (payload.kind) {
    case "wallet_trades":
      return { kind: "wallet_trades", trades: list("trades").map((t) => ({ ...t, blockTime: date(t.blockTime) })) as unknown as WalletTrade[] };
    case "pool_trades":
      return { kind: "pool_trades", trades: list("trades").map((t) => ({ ...t, blockTime: date(t.blockTime) })) as unknown as PoolTrade[] };
    case "token_pools":
      return { kind: "token_pools", pools: list("pools").map((p) => ({ ...p, createdAt: date(p.createdAt), lastTradeAt: maybeDate(p.lastTradeAt) })) as unknown as TokenPool[] };
    case "ohlcv":
      return { kind: "ohlcv", candles: list("candles").map((c) => ({ ...c, ts: date(c.ts) })) as unknown as SourcedCandle[], empty: payload.empty === true };
    case "token_prices":
      return { kind: "token_prices", prices: list("prices").map((p) => ({ ...p, lastTradeAt: maybeDate(p.lastTradeAt) })) as unknown as TokenPrice[] };
    case "coin_chart":
      return { kind: "coin_chart", points: list("points").map((p) => ({ ...p, ts: date(p.ts) })) as unknown as CoinPricePoint[] };
    default:
      throw new Error(`unknown stored market payload kind: ${String(payload.kind)}`);
  }
}

export async function loadMarketResults(db: AnyDb, scanId: string): Promise<MarketResult[]> {
  const rows = await db.select().from(scanMarketRequests).where(eq(scanMarketRequests.scanId, scanId)).orderBy(asc(scanMarketRequests.createdAt));
  return rows.map((r) => {
    const stored = r.result as { request: MarketRequest; data?: Obj; error?: string; httpStatus?: number | null };
    return r.ok
      ? { request: stored.request, ok: true as const, data: revive(stored.data ?? {}) }
      : { request: stored.request, ok: false as const, error: stored.error ?? "unknown", httpStatus: stored.httpStatus ?? null };
  });
}

/** Stores one request's result. A second write of the same key keeps the first (the step was re-run). */
export async function saveMarketResult(db: AnyDb, scanId: string, result: MarketResult): Promise<void> {
  const stored = result.ok
    ? { request: result.request, data: result.data }
    : { request: result.request, error: result.error, httpStatus: result.httpStatus };
  await db
    .insert(scanMarketRequests)
    .values({ scanId, key: result.request.key, kind: result.request.kind, ok: result.ok, result: JSON.parse(JSON.stringify(stored)) as Obj })
    .onConflictDoNothing();
}

/** Ends evidence gathering (`fetch` → `assign`), with why it stopped early, if it did. False if another writer did. */
export async function finishPriceFetch(db: AnyDb, scanId: string, stop: string | null): Promise<boolean> {
  const rows = await db
    .update(scans)
    .set({ pricePhase: "assign", priceStop: stop, updatedAt: sql`now()` })
    .where(and(eq(scans.id, scanId), eq(scans.pricePhase, "fetch")))
    .returning({ id: scans.id });
  return rows.length > 0;
}

export interface AssignedLeg {
  legId: number;
  assignment: PriceAssignment;
  receipt: PriceReceipt | null;
}

export interface PriceChunkCommit {
  scanId: string;
  /** The cursor the chunk was planned from: the commit applies only if the scan still holds it. */
  prevCursor: number | null;
  /** The last event id of the chunk. */
  nextCursor: number;
  assigned: readonly AssignedLeg[];
  /** Events pricing found to be spam (the rule's no-market half): their kind becomes `spam`. */
  spamEventIds: readonly number[];
}

/**
 * Commits one chunk in ONE statement: upsert its assignments (with receipt detail) on `leg_id`, mark its spam
 * events, add the priced legs to `legs_priced`, and move the cursor. Compare-and-set on the cursor: returns
 * false and writes nothing when another writer already committed this chunk.
 */
export async function commitPriceChunk(db: AnyDb, c: PriceChunkCommit): Promise<boolean> {
  const rows = JSON.stringify(
    c.assigned.map((a) => ({
      leg_id: a.legId, usd_unit_price: a.assignment.usdUnitPrice, tier: a.assignment.tier, receipt_id: a.assignment.receiptId,
      reason: a.assignment.reason, receipt_detail: a.receipt,
    })),
  );
  const priced = c.assigned.filter((a) => a.assignment.tier !== "needs_review").length;
  const result = await db.execute(sql`
    WITH guard AS (
      SELECT id FROM scans
      WHERE id = ${c.scanId}::text AND price_phase = 'assign' AND price_cursor IS NOT DISTINCT FROM ${c.prevCursor}::bigint
      FOR UPDATE
    ),
    pa AS (
      INSERT INTO price_assignments (leg_id, usd_unit_price, tier, receipt_id, reason, receipt_detail)
      SELECT x.leg_id, x.usd_unit_price::numeric, x.tier::price_tier, x.receipt_id, x.reason, x.receipt_detail
      FROM jsonb_to_recordset(${rows}::jsonb)
        AS x(leg_id bigint, usd_unit_price text, tier text, receipt_id bigint, reason text, receipt_detail jsonb)
      CROSS JOIN guard
      ON CONFLICT (leg_id) DO UPDATE
        SET usd_unit_price = excluded.usd_unit_price, tier = excluded.tier, receipt_id = excluded.receipt_id,
            reason = excluded.reason, receipt_detail = excluded.receipt_detail
      RETURNING 1
    ),
    sp AS (
      UPDATE events e SET kind = 'spam'
      FROM guard g WHERE e.scan_id = g.id AND e.id = ANY(${`{${c.spamEventIds.join(",")}}`}::bigint[])
      RETURNING 1
    ),
    upd AS (
      UPDATE scans s SET price_cursor = ${c.nextCursor}::bigint, legs_priced = s.legs_priced + ${priced}::int, updated_at = now()
      FROM guard g WHERE s.id = g.id
      RETURNING s.id
    )
    SELECT (SELECT count(*) FROM pa)::int AS assigned, (SELECT count(*) FROM sp)::int AS spam, (SELECT count(*) FROM upd)::int AS moved
  `);
  const [row] = (result as unknown as { rows: { moved: number }[] }).rows;
  return Number(row?.moved ?? 0) > 0;
}

/** Tier and reason of every assignment of the scan, plus its leg count and spam events (for pricing_coverage). */
export async function scanAssignmentSummary(db: AnyDb, scanId: string): Promise<{ rows: { tier: string; reason: string | null; n: number }[]; legsTotal: number; spamEvents: number }> {
  const rows = await db
    .select({ tier: priceAssignments.tier, reason: priceAssignments.reason, n: count() })
    .from(priceAssignments)
    .innerJoin(legs, eq(priceAssignments.legId, legs.id))
    .innerJoin(events, eq(legs.eventId, events.id))
    .where(eq(events.scanId, scanId))
    .groupBy(priceAssignments.tier, priceAssignments.reason);
  const [total] = await db.select({ n: count() }).from(legs).innerJoin(events, eq(legs.eventId, events.id)).where(eq(events.scanId, scanId));
  const [spam] = await db.select({ n: count() }).from(events).where(and(eq(events.scanId, scanId), eq(events.kind, "spam")));
  return { rows: rows.map((r) => ({ ...r, n: Number(r.n) })), legsTotal: Number(total?.n ?? 0), spamEvents: Number(spam?.n ?? 0) };
}

/** Ends pricing (`assign` → `done`) with its coverage. False if another writer did. */
export async function finishPricing(db: AnyDb, scanId: string, coverage: PricingCoverage): Promise<boolean> {
  const rows = await db
    .update(scans)
    .set({ pricePhase: "done", pricingCoverage: coverage, updatedAt: sql`now()` })
    .where(and(eq(scans.id, scanId), inArray(scans.pricePhase, ["fetch", "assign"])))
    .returning({ id: scans.id });
  return rows.length > 0;
}

/** Legs of the scan with no assignment yet (the fallback after a failed price step). */
export async function unassignedLegIds(db: AnyDb, scanId: string): Promise<number[]> {
  const rows = await db
    .select({ id: legs.id })
    .from(legs)
    .innerJoin(events, eq(legs.eventId, events.id))
    .leftJoin(priceAssignments, eq(priceAssignments.legId, legs.id))
    .where(and(eq(events.scanId, scanId), isNull(priceAssignments.legId)));
  return rows.map((r) => r.id);
}
