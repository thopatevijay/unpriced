import { inArray, sql, type SQL } from "drizzle-orm";
import { receipts } from "@/db/schema";
import type { EventKind, LegDirection, LegRole } from "@/core/ledger/types";
import type { PublicLink } from "@/core/market/types";
import { REFERENCE_MINTS } from "@/core/pricing/reference-assets";
import type { NeedsReviewReason, PriceReceipt, PriceTier } from "@/core/pricing/types";
import { VALUE_SORT_SCALE, type EventCursor, type EventView } from "@/core/scans/api-schemas";
import { rowsOf } from "./fx";
import type { AnyDb } from "./types";

// The fix list's reads (M2-07). An event's main token movement ("primary leg") is its first trade leg in a token
// other than SOL/USDC/USDT, else its first trade leg, else its first leg; the row's tier is that leg's tier.
// Value at stake is the largest USD value among the event's priced legs (raw / 10^decimals × usd_unit_price).
// Pages are ordered by it descending, unpriced events last, then oldest first, so while a scan is still reading
// (nothing priced) the order is M1-05's oldest-first order.

export interface FixLeg {
  id: number;
  n: number;
  mint: string;
  rawAmount: string;
  decimals: number;
  direction: LegDirection;
  uiMultiplier: string | null;
  role: LegRole;
  tier: PriceTier | null;
  usdUnitPrice: string | null;
  reason: NeedsReviewReason | null;
  receiptId: number | null;
  receipt: PriceReceipt | null;
}

export interface FixEvent {
  id: number;
  signature: string;
  ixIndex: number;
  slot: number;
  blockTime: Date;
  kind: EventKind;
  notes: Record<string, unknown> | null;
  primaryN: number | null;
  /** The sort key (USD, `VALUE_SORT_SCALE` digits), null when no leg is priced. */
  sortValue: string | null;
  legs: FixLeg[];
}

export interface FixPageQuery {
  view: EventView;
  tiers?: readonly PriceTier[];
  reason?: NeedsReviewReason;
  after: EventCursor | null;
  limit: number;
  /** One leg's event only (the receipt drawer). */
  legId?: number;
}

const refMints = (): SQL => sql`${`{${[...REFERENCE_MINTS].join(",")}}`}::text[]`;

/** Per event of the scan: primary leg n/tier/reason and the sort value. */
function eventsCte(scanId: string): SQL {
  return sql`
    SELECT e.id, e.signature, e.ix_index, e.slot, e.block_time, e.kind::text AS kind, e.notes,
           pl.n AS primary_n, pl.tier AS primary_tier, pl.reason AS primary_reason,
           (SELECT count(*) FROM legs lc WHERE lc.event_id = e.id)::int AS leg_count,
           round(val.v, ${sql.raw(String(VALUE_SORT_SCALE))}) AS sort_value
    FROM events e
    LEFT JOIN LATERAL (
      SELECT l.n, pa.tier::text AS tier, pa.reason
      FROM legs l LEFT JOIN price_assignments pa ON pa.leg_id = l.id
      WHERE l.event_id = e.id
      ORDER BY (l.role = 'trade') DESC, (l.mint = ANY(${refMints()})) ASC, l.n ASC
      LIMIT 1
    ) pl ON true
    LEFT JOIN LATERAL (
      SELECT max(l.raw_amount / power(10::numeric, l.decimals) * pa.usd_unit_price) AS v
      FROM legs l JOIN price_assignments pa ON pa.leg_id = l.id
      WHERE l.event_id = e.id AND pa.usd_unit_price IS NOT NULL
    ) val ON true
    WHERE e.scan_id = ${scanId}::text`;
}

function viewFilter(view: EventView): SQL {
  if (view === "fix") return sql`AND x.kind <> 'spam' AND x.leg_count > 0`;
  if (view === "spam") return sql`AND x.kind = 'spam'`;
  return sql``;
}

function keyset(after: EventCursor | null): SQL {
  if (!after) return sql``;
  const tail = sql`(x.block_time, x.signature, x.ix_index) > (${after.blockTime.toISOString()}::timestamptz, ${after.signature}::text, ${after.ixIndex}::int)`;
  if (after.valueUsd === null) return sql`AND x.sort_value IS NULL AND ${tail}`;
  const v = sql`${after.valueUsd}::numeric`;
  return sql`AND (x.sort_value IS NULL OR x.sort_value < ${v} OR (x.sort_value = ${v} AND ${tail}))`;
}

interface EventRow {
  id: string | number;
  signature: string;
  ix_index: number;
  slot: string | number;
  block_time: string | Date;
  kind: EventKind;
  notes: Record<string, unknown> | null;
  primary_n: number | null;
  sort_value: string | null;
}

/** One page of events in fix-list order, with every leg and its assignment. Returns up to `limit + 1`. */
export async function listFixPage(db: AnyDb, scanId: string, q: FixPageQuery): Promise<FixEvent[]> {
  const tierFilter = q.tiers && q.tiers.length > 0 ? sql`AND x.primary_tier = ANY(${`{${q.tiers.join(",")}}`}::text[])` : sql``;
  const reasonFilter = q.reason ? sql`AND x.primary_tier = 'needs_review' AND x.primary_reason = ${q.reason}::text` : sql``;
  const legFilter = q.legId ? sql`AND x.id = (SELECT event_id FROM legs WHERE id = ${q.legId}::bigint)` : sql``;
  const result = await db.execute(sql`
    WITH x AS (${eventsCte(scanId)})
    SELECT x.id, x.signature, x.ix_index, x.slot, x.block_time, x.kind, x.notes, x.primary_n, x.sort_value::text AS sort_value
    FROM x
    WHERE true ${viewFilter(q.view)} ${tierFilter} ${reasonFilter} ${legFilter} ${keyset(q.after)}
    ORDER BY x.sort_value DESC NULLS LAST, x.block_time ASC, x.signature ASC, x.ix_index ASC
    LIMIT ${q.limit + 1}`);
  const rows = rowsOf<EventRow>(result);
  const legs = await legsOf(db, rows.map((r) => Number(r.id)));
  return rows.map((r) => ({
    id: Number(r.id),
    signature: r.signature,
    ixIndex: r.ix_index,
    slot: Number(r.slot),
    blockTime: new Date(r.block_time),
    kind: r.kind,
    notes: r.notes ?? null,
    primaryN: r.primary_n,
    sortValue: r.sort_value,
    legs: legs.get(Number(r.id)) ?? [],
  }));
}

interface LegRow {
  id: string | number;
  event_id: string | number;
  n: number;
  mint: string;
  raw_amount: string;
  decimals: number;
  direction: LegDirection;
  ui_multiplier: string | null;
  role: LegRole;
  tier: PriceTier | null;
  usd_unit_price: string | null;
  reason: NeedsReviewReason | null;
  receipt_id: string | number | null;
  receipt_detail: PriceReceipt | null;
}

async function legsOf(db: AnyDb, eventIds: readonly number[]): Promise<Map<number, FixLeg[]>> {
  const out = new Map<number, FixLeg[]>();
  if (eventIds.length === 0) return out;
  const result = await db.execute(sql`
    SELECT l.id, l.event_id, l.n, l.mint, l.raw_amount::text AS raw_amount, l.decimals, l.direction::text AS direction,
           l.ui_multiplier::text AS ui_multiplier, l.role::text AS role, pa.tier::text AS tier,
           pa.usd_unit_price::text AS usd_unit_price, pa.reason, pa.receipt_id, pa.receipt_detail
    FROM legs l LEFT JOIN price_assignments pa ON pa.leg_id = l.id
    WHERE l.event_id = ANY(${`{${eventIds.join(",")}}`}::bigint[])
    ORDER BY l.event_id, l.n`);
  for (const r of rowsOf<LegRow>(result)) {
    const leg: FixLeg = {
      id: Number(r.id),
      n: r.n,
      mint: r.mint,
      rawAmount: r.raw_amount,
      decimals: r.decimals,
      direction: r.direction,
      uiMultiplier: r.ui_multiplier,
      role: r.role,
      tier: r.tier,
      usdUnitPrice: r.usd_unit_price,
      reason: r.reason,
      receiptId: r.receipt_id === null ? null : Number(r.receipt_id),
      receipt: r.receipt_detail,
    };
    const eventId = Number(r.event_id);
    out.set(eventId, [...(out.get(eventId) ?? []), leg]);
  }
  return out;
}

export interface FixSummaryCounts {
  events: number;
  before: number;
  after: number;
  tiers: Record<string, number>;
  reasons: Record<string, number>;
  spam: number;
  /** The oldest event read (the `tx_cap` banner names it). */
  oldest: Date | null;
}

/** The fix list's counts over the whole scan (events, not token movements). */
export async function fixSummary(db: AnyDb, scanId: string): Promise<FixSummaryCounts> {
  const result = await db.execute(sql`
    WITH x AS (${eventsCte(scanId)}),
    f AS (
      SELECT x.*,
        EXISTS (SELECT 1 FROM legs l WHERE l.event_id = x.id AND NOT (l.mint = ANY(${refMints()}))) AS has_token
      FROM x WHERE x.kind <> 'spam' AND x.leg_count > 0
    )
    SELECT 'total' AS k, NULL AS g, count(*)::int AS n FROM f
    UNION ALL SELECT 'before', NULL, count(*)::int FROM f WHERE has_token
    UNION ALL SELECT 'after', NULL, count(*)::int FROM f WHERE has_token AND primary_tier = 'needs_review'
    UNION ALL SELECT 'tier', primary_tier, count(*)::int FROM f WHERE primary_tier IS NOT NULL GROUP BY primary_tier
    UNION ALL SELECT 'reason', primary_reason, count(*)::int FROM f WHERE primary_tier = 'needs_review' GROUP BY primary_reason
    UNION ALL SELECT 'spam', NULL, count(*)::int FROM x WHERE x.kind = 'spam'`);
  const oldest = await db.execute(sql`SELECT min(block_time) AS t FROM events WHERE scan_id = ${scanId}::text`);
  const t = rowsOf<{ t: string | Date | null }>(oldest)[0]?.t ?? null;
  const out: FixSummaryCounts = { events: 0, before: 0, after: 0, tiers: {}, reasons: {}, spam: 0, oldest: t === null ? null : new Date(t) };
  for (const r of rowsOf<{ k: string; g: string | null; n: number }>(result)) {
    if (r.k === "total") out.events = r.n;
    else if (r.k === "before") out.before = r.n;
    else if (r.k === "after") out.after = r.n;
    else if (r.k === "spam") out.spam = r.n;
    else if (r.k === "tier" && r.g) out.tiers[r.g] = r.n;
    else if (r.k === "reason") out.reasons[r.g ?? "unknown"] = r.n;
  }
  return out;
}

export interface StoredReceipt {
  id: number;
  endpoint: string;
  params: Record<string, unknown>;
  fetchedAt: Date;
  responseSha256: string;
  pool: string | null;
  dex: string | null;
  block: number | null;
  candleTs: Date | null;
  publicLinks: PublicLink[];
}

/** The `receipts` rows behind a price, in the order asked. */
export async function getReceipts(db: AnyDb, ids: readonly number[]): Promise<StoredReceipt[]> {
  if (ids.length === 0) return [];
  const rows = await db.select().from(receipts).where(inArray(receipts.id, [...ids]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [{ ...r, params: r.params, publicLinks: r.publicLinks }] : [];
  });
}
