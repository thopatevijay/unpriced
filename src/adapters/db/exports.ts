// The exports read model (M3-04): one scan's events, legs and assignments (oldest first), fiat joined in at read
// time from fx_hourly (getFiatValues, ADR 0005) and its dead-market records, as the pure formatters' ExportScan.
// Read-only. The dead records' liquidity series is not read: exports carry no CoinGecko series (organiser rule).
import { eq, sql } from "drizzle-orm";
import { deadRecords } from "@/db/schema";
import type { ExportDeadRecord, ExportEvent, ExportLeg, ExportScan } from "@/core/exports/types";
import { displaySymbol } from "@/core/ledger/symbol";
import type { EventKind, LegDirection, LegRole } from "@/core/ledger/types";
import type { Fiat } from "@/core/pricing/currencies";
import type { NeedsReviewReason, PriceReceipt, PriceTier } from "@/core/pricing/types";
import { deadRecordValues, heldAtLastTrade } from "./dead-tokens";
import { getFiatValues, rowsOf } from "./fx";
import { getScan } from "./scans";
import type { AnyDb } from "./types";

interface Row {
  event_id: string | number;
  signature: string;
  ix_index: number;
  slot: string | number;
  block_time: string | Date;
  kind: EventKind;
  leg_id: string | number | null;
  n: number | null;
  mint: string | null;
  raw_amount: string | null;
  decimals: number | null;
  direction: LegDirection | null;
  role: LegRole | null;
  tier: PriceTier | null;
  usd_unit_price: string | null;
  reason: NeedsReviewReason | null;
  source: PriceReceipt["source"] | null;
}

async function exportEvents(db: AnyDb, scanId: string, fiatByLeg: ReadonlyMap<number, string | null>): Promise<ExportEvent[]> {
  const result = await db.execute(sql`
    SELECT e.id AS event_id, e.signature, e.ix_index, e.slot, e.block_time, e.kind::text AS kind,
           l.id AS leg_id, l.n, l.mint, l.raw_amount::text AS raw_amount, l.decimals, l.direction::text AS direction,
           l.role::text AS role, pa.tier::text AS tier, pa.usd_unit_price::text AS usd_unit_price, pa.reason,
           pa.receipt_detail->>'source' AS source
    FROM events e
    LEFT JOIN legs l ON l.event_id = e.id
    LEFT JOIN price_assignments pa ON pa.leg_id = l.id
    WHERE e.scan_id = ${scanId}::text
    ORDER BY e.block_time, e.signature, e.ix_index, l.n`);
  const events = new Map<number, ExportEvent>();
  for (const r of rowsOf<Row>(result)) {
    const id = Number(r.event_id);
    const event = events.get(id) ?? {
      signature: r.signature, ixIndex: r.ix_index, slot: Number(r.slot), blockTime: new Date(r.block_time), kind: r.kind, legs: [],
    };
    events.set(id, event);
    const leg = toLeg(r, fiatByLeg);
    if (leg) event.legs.push(leg);
  }
  return [...events.values()];
}

function toLeg(r: Row, fiatByLeg: ReadonlyMap<number, string | null>): ExportLeg | null {
  if (r.leg_id === null || r.n === null || r.mint === null || r.raw_amount === null || r.decimals === null || !r.direction || !r.role) return null;
  const id = Number(r.leg_id);
  return {
    id, n: r.n, mint: r.mint,
    // Only reference assets have a symbol today (BL-01 7470197479: no token metadata is stored per scan).
    symbol: displaySymbol(r.mint),
    rawAmount: r.raw_amount, decimals: r.decimals, direction: r.direction, role: r.role,
    tier: r.tier, usdUnitPrice: r.usd_unit_price, fiatUnitPrice: fiatByLeg.get(id) ?? null,
    reason: r.reason, source: r.usd_unit_price === null ? null : r.source,
  };
}

async function exportDeadRecords(db: AnyDb, scanId: string, fiat: Fiat): Promise<ExportDeadRecord[]> {
  const rows = await db
    .select({
      mint: deadRecords.mint, lastTradeAt: deadRecords.lastTradeAt, lastTradeUsd: deadRecords.lastTradeUsd,
      lastTradePriceUsd: deadRecords.lastTradePriceUsd, lastTradePriceSource: deadRecords.lastTradePriceSource,
      reserveUsdNow: deadRecords.reserveUsdNow, poolStatus: deadRecords.poolStatus, topHolderShare: deadRecords.topHolderShare,
      securityFlags: deadRecords.securityFlags, deadRule: deadRecords.deadRule, recordCoverage: deadRecords.recordCoverage,
      receiptIds: deadRecords.receiptIds, factReceipts: deadRecords.factReceipts,
    })
    .from(deadRecords)
    .where(eq(deadRecords.scanId, scanId))
    .orderBy(deadRecords.mint);
  // M3-09: only the derived value at the last trade (held × price × hourly FX), never the price's response.
  const values = await deadRecordValues(db, scanId, rows, await heldAtLastTrade(db, scanId), fiat);
  return rows.map((r) => {
    const v = values.get(r.mint);
    return {
      ...r,
      deadRule: r.deadRule as ExportDeadRecord["deadRule"],
      valueAtLastTradeUsd: v?.usd ?? null,
      valueAtLastTradeFiat: v?.value ?? null,
      valueAtLastTradeFx: v?.fx ?? null,
    };
  });
}

export interface ExportScanQuery {
  fiat: Fiat;
  /** Site origin for receipt links. */
  origin: string;
  now: Date;
}

/** The scan as the export formatters take it, or undefined for an unknown id. */
export async function loadExportScan(db: AnyDb, scanId: string, q: ExportScanQuery): Promise<ExportScan | undefined> {
  const scan = await getScan(db, scanId);
  if (!scan) return undefined;
  const fiatValues = await getFiatValues(db, scanId, q.fiat);
  const fiatByLeg = new Map(fiatValues.map((v) => [v.legId, v.fiatUnitPrice]));
  const [events, dead] = await Promise.all([exportEvents(db, scanId, fiatByLeg), exportDeadRecords(db, scanId, q.fiat)]);
  return {
    id: scan.id,
    wallet: scan.wallet,
    historyCoverage: scan.historyCoverage,
    historyCoverageReason: scan.historyCoverageReason,
    pricingCoverage: scan.pricingCoverage,
    fiat: q.fiat,
    origin: q.origin,
    generatedAt: q.now,
    events,
    deadRecords: dead,
  };
}

// The Koinly Custom Prices read (M3-03): every token movement of a scan's non-spam events with its price assignment, oldest
// first. Legs without an assignment (pricing not reached them yet) are left out.

export interface KoinlyExportLeg {
  signature: string;
  ixIndex: number;
  blockTime: Date;
  n: number;
  mint: string;
  rawAmount: string;
  decimals: number;
  tier: PriceTier;
  usdUnitPrice: string | null;
  /** The assignment's own receipt row (every priced leg has one). */
  receiptId: number | null;
  receipt: PriceReceipt | null;
}

interface KoinlyRow {
  signature: string;
  ix_index: number;
  block_time: string | Date;
  n: number;
  mint: string;
  raw_amount: string;
  decimals: number;
  tier: PriceTier;
  usd_unit_price: string | null;
  receipt_id: string | number | null;
  receipt_detail: PriceReceipt | null;
}

/** The scan's priced (or `needs_review`) legs; `mint` narrows to one token. */
export async function listKoinlyExportLegs(db: AnyDb, scanId: string, mint?: string): Promise<KoinlyExportLeg[]> {
  const mintFilter = mint ? sql`AND l.mint = ${mint}::text` : sql``;
  const result = await db.execute(sql`
    SELECT e.signature, e.ix_index, e.block_time, l.n, l.mint, l.raw_amount::text AS raw_amount, l.decimals,
           pa.tier::text AS tier, pa.usd_unit_price::text AS usd_unit_price, pa.receipt_id, pa.receipt_detail
    FROM events e
    JOIN legs l ON l.event_id = e.id
    JOIN price_assignments pa ON pa.leg_id = l.id
    WHERE e.scan_id = ${scanId}::text AND e.kind <> 'spam' ${mintFilter}
    ORDER BY e.block_time, e.signature, e.ix_index, l.n`);
  return rowsOf<KoinlyRow>(result).map((r) => ({
    signature: r.signature,
    ixIndex: r.ix_index,
    blockTime: new Date(r.block_time),
    n: r.n,
    mint: r.mint,
    rawAmount: r.raw_amount,
    decimals: r.decimals,
    tier: r.tier,
    usdUnitPrice: r.usd_unit_price,
    receiptId: r.receipt_id === null ? null : Number(r.receipt_id),
    receipt: r.receipt_detail,
  }));
}
