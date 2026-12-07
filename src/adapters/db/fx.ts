import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { fxHourly } from "@/db/schema";
import type { Fiat } from "@/core/pricing/currencies";
import { FX_MAX_AGE_MS, toFiat, type FxRate } from "@/core/pricing/fx";
import type { PriceTier } from "@/core/pricing/types";
import type { AnyDb } from "./types";

// FX read model (M2-03, ADR 0005). Prices stay in USD; fiat is joined in from `fx_hourly` when results
// are read, so switching currency never re-scans. The SQL only finds the candidate rate (the latest hour
// at or before the event, at most 2 h old); the conversion itself is the pure `toFiat` in core.

/** Stored rates for `fiat` with `from ≤ hour ≤ to`, oldest first. */
export async function listFxRates(db: AnyDb, fiat: string, from: Date, to: Date): Promise<FxRate[]> {
  const rows = await db
    .select({ hour: fxHourly.hour, usdToFiat: fxHourly.usdToFiat })
    .from(fxHourly)
    .where(and(eq(fxHourly.fiat, fiat), gte(fxHourly.hour, from), lte(fxHourly.hour, to)))
    .orderBy(asc(fxHourly.hour));
  return rows;
}

export interface LegFiatValue {
  legId: number;
  signature: string;
  ixIndex: number;
  n: number;
  blockTime: Date;
  tier: PriceTier;
  /** Null for `needs_review`. */
  usdUnitPrice: string | null;
  fiat: Fiat;
  /** Null when the leg has no USD price or the rate is missing (`fx_gap`). */
  fiatUnitPrice: string | null;
  /** `ok`, `fx_gap` (USD shown with an FX-gap note), or null when the leg has no USD price. */
  fx: "ok" | "fx_gap" | null;
  rateHour: Date | null;
}

export interface FiatValueQuery {
  /** Restrict to events with `from ≤ block_time ≤ to` (a page of the events API). */
  from?: Date;
  to?: Date;
  /** Restrict to these legs (a value-sorted page of the events API, M2-07). */
  legIds?: readonly number[];
}

interface FiatRow {
  leg_id: string | number;
  signature: string;
  ix_index: number;
  n: number;
  block_time: string | Date;
  tier: PriceTier;
  usd_unit_price: string | null;
  fx_hour: string | Date | null;
  usd_to_fiat: string | null;
}

const maxAge = sql.raw(`interval '${FX_MAX_AGE_MS / 1000} seconds'`);

/** Every priced leg of the scan with its fiat unit price, computed at read time. */
export async function getFiatValues(db: AnyDb, scanId: string, fiat: Fiat, q: FiatValueQuery = {}): Promise<LegFiatValue[]> {
  const fromFilter = q.from ? sql`AND e.block_time >= ${q.from.toISOString()}::timestamptz` : sql``;
  const toFilter = q.to ? sql`AND e.block_time <= ${q.to.toISOString()}::timestamptz` : sql``;
  const legFilter = q.legIds ? sql`AND l.id = ANY(${`{${q.legIds.join(",")}}`}::bigint[])` : sql``;
  const eventFilter = sql`${fromFilter} ${toFilter} ${legFilter}`;
  const result = await db.execute(sql`
    SELECT l.id AS leg_id, e.signature, e.ix_index, l.n, e.block_time, pa.tier, pa.usd_unit_price,
           fx.hour AS fx_hour, fx.usd_to_fiat
    FROM price_assignments pa
    JOIN legs l ON l.id = pa.leg_id
    JOIN events e ON e.id = l.event_id
    LEFT JOIN LATERAL (
      SELECT f.hour, f.usd_to_fiat FROM fx_hourly f
      WHERE f.fiat = ${fiat}::text AND f.hour <= e.block_time AND f.hour >= e.block_time - ${maxAge}
      ORDER BY f.hour DESC LIMIT 1
    ) fx ON pa.usd_unit_price IS NOT NULL
    WHERE e.scan_id = ${scanId}::text ${eventFilter}
    ORDER BY e.block_time, e.signature, e.ix_index, l.n`);
  return rowsOf<FiatRow>(result).map((r) => toLegFiatValue(r, fiat));
}

function toLegFiatValue(r: FiatRow, fiat: Fiat): LegFiatValue {
  const blockTime = new Date(r.block_time);
  const rates: FxRate[] = r.fx_hour && r.usd_to_fiat ? [{ hour: new Date(r.fx_hour), usdToFiat: r.usd_to_fiat }] : [];
  const base = { legId: Number(r.leg_id), signature: r.signature, ixIndex: r.ix_index, n: r.n, blockTime, tier: r.tier, usdUnitPrice: r.usd_unit_price, fiat };
  if (r.usd_unit_price === null) return { ...base, fiatUnitPrice: null, fx: null, rateHour: null };
  const v = toFiat(r.usd_unit_price, fiat, blockTime, rates);
  return v.ok ? { ...base, fiatUnitPrice: v.value, fx: "ok", rateHour: v.rateHour } : { ...base, fiatUnitPrice: null, fx: "fx_gap", rateHour: null };
}

export interface FxGapRange {
  /** Priced legs with no rate within 2 h. */
  gaps: number;
  from: Date | null;
  to: Date | null;
}

/** How many priced legs of the scan lack a `fiat` rate, and the time span they cover (0 calls). */
export async function fxGapRange(db: AnyDb, scanId: string, fiat: Fiat): Promise<FxGapRange> {
  if (fiat === "usd") return { gaps: 0, from: null, to: null };
  const result = await db.execute(sql`
    SELECT count(*)::int AS gaps, min(e.block_time) AS from_t, max(e.block_time) AS to_t
    FROM price_assignments pa
    JOIN legs l ON l.id = pa.leg_id
    JOIN events e ON e.id = l.event_id
    WHERE e.scan_id = ${scanId}::text AND pa.usd_unit_price IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM fx_hourly f
        WHERE f.fiat = ${fiat}::text AND f.hour <= e.block_time AND f.hour >= e.block_time - ${maxAge}
      )`);
  const [row] = rowsOf<{ gaps: number; from_t: string | Date | null; to_t: string | Date | null }>(result);
  return {
    gaps: row?.gaps ?? 0,
    from: row?.from_t ? new Date(row.from_t) : null,
    to: row?.to_t ? new Date(row.to_t) : null,
  };
}

/** Rows of a raw `execute`: node-postgres and neon-http both return `{ rows }`. */
export function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}
