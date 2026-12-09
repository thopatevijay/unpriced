// The dead-token read model (M3-02, docs/design/screens/dead-tokens.md): a scan's dead-market records (only rows
// whose rule fired), the receipts behind one record's facts, and how much of each token the wallet held at its last
// trade (from the scan's own ledger: Helius history) and what that was worth at the last trade's price in the chosen
// fiat (M3-09: held × price × the hourly rate at the last trade, fiat applied at read time, ADR 0005). Read-only; no
// outbound call: a missing rate is an FX gap here; the pages start its background load (BL-01 7482701452).
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { deadRecords, type DeadRecordRow } from "@/db/schema";
import type { Fiat } from "@/core/pricing/currencies";
import { FX_MAX_AGE_MS, type FxRate } from "@/core/pricing/fx";
import { lastTradeValue, type LastTradeValue } from "@/core/records/price";
import { seriesInFiat, seriesRateTime, volumeDays, type SeriesInFiat } from "@/core/records/series-fx";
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
  /** Value at the last trade in the chosen fiat, by mint. */
  values: Map<string, LastTradeValue>;
}

export interface DeadTokenRecord {
  scan: Scan;
  record: DeadRecordRow;
  receipts: StoredReceipt[];
  held: HeldAmount | null;
  value: LastTradeValue;
  /** The daily traded volume in the chosen fiat (BL-01 7524241395), or in USD with the day starts still unrated. */
  series: SeriesInFiat;
}

const maxAge = sql.raw(`interval '${FX_MAX_AGE_MS / 1000} seconds'`);

/** The stored `fiat` rate at each dead record's last trade (latest hour at or before it, at most 2 h old), by mint. */
async function lastTradeRates(db: AnyDb, scanId: string, fiat: Fiat, mint?: string): Promise<Map<string, FxRate>> {
  if (fiat === "usd") return new Map();
  const result = await db.execute(sql`
    SELECT d.mint, fx.hour, fx.usd_to_fiat
    FROM dead_records d
    JOIN LATERAL (
      SELECT f.hour, f.usd_to_fiat FROM fx_hourly f
      WHERE f.fiat = ${fiat}::text AND f.hour <= d.last_trade_at AND f.hour >= d.last_trade_at - ${maxAge}
      ORDER BY f.hour DESC LIMIT 1
    ) fx ON true
    WHERE d.scan_id = ${scanId}::text ${mint === undefined ? sql`` : sql`AND d.mint = ${mint}::text`}`);
  type Row = { mint: string; hour: string | Date; usd_to_fiat: string };
  return new Map(rowsOf<Row>(result).map((r) => [r.mint, { hour: new Date(r.hour), usdToFiat: r.usd_to_fiat }]));
}

/** The stored `fiat` rate for each day start of a series (latest hour at or before it, at most 2 h old). */
async function seriesRates(db: AnyDb, fiat: Fiat, days: readonly string[]): Promise<FxRate[]> {
  if (fiat === "usd" || days.length === 0) return [];
  const starts = `{${days.map((d) => seriesRateTime(d).toISOString()).join(",")}}`;
  const result = await db.execute(sql`
    SELECT DISTINCT fx.hour, fx.usd_to_fiat
    FROM unnest(${starts}::timestamptz[]) AS t(at)
    JOIN LATERAL (
      SELECT f.hour, f.usd_to_fiat FROM fx_hourly f
      WHERE f.fiat = ${fiat}::text AND f.hour <= t.at AND f.hour >= t.at - ${maxAge}
      ORDER BY f.hour DESC LIMIT 1
    ) fx ON true`);
  type Row = { hour: string | Date; usd_to_fiat: string };
  return rowsOf<Row>(result).map((r) => ({ hour: new Date(r.hour), usdToFiat: r.usd_to_fiat }));
}

/** A record's value at its last trade. No ledger row up to the last trade means the wallet held none then. */
export function recordValue(
  row: Pick<DeadRecordRow, "lastTradePriceUsd" | "lastTradeAt">,
  held: HeldAmount | undefined,
  fiat: Fiat,
  rate: FxRate | undefined,
): LastTradeValue {
  return lastTradeValue(held ?? { raw: "0", decimals: 0 }, row.lastTradePriceUsd, row.lastTradeAt, fiat, rate ? [rate] : []);
}

/** Values at the last trade of the scan's records in `fiat`, by mint (0 calls). */
export async function deadRecordValues(
  db: AnyDb,
  scanId: string,
  rows: readonly Pick<DeadRecordRow, "mint" | "lastTradePriceUsd" | "lastTradeAt">[],
  held: ReadonlyMap<string, HeldAmount>,
  fiat: Fiat,
): Promise<Map<string, LastTradeValue>> {
  const rates = await lastTradeRates(db, scanId, fiat);
  return new Map(rows.map((r) => [r.mint, recordValue(r, held.get(r.mint), fiat, rates.get(r.mint))]));
}

interface HeldRow {
  mint: string;
  raw: string;
  decimals: number;
}

/** Net held amount per mint up to each record's last trade (non-spam, non-failed events; every leg role). */
export async function heldAtLastTrade(db: AnyDb, scanId: string, mint?: string): Promise<Map<string, HeldAmount>> {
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
export async function loadDeadTokens(db: AnyDb, scanId: string, fiat: Fiat = "usd"): Promise<DeadTokenList | undefined> {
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
  return { scan, records, held, values: await deadRecordValues(db, scanId, records, held, fiat) };
}

/** One dead token's record with the receipts behind its facts; `record` undefined when the scan has none for `mint`. */
export async function loadDeadRecord(
  db: AnyDb,
  scanId: string,
  mint: string,
  fiat: Fiat = "usd",
): Promise<{ scan: Scan; found?: DeadTokenRecord } | undefined> {
  const scan = await getScan(db, scanId);
  if (!scan) return undefined;
  const [record] = await db
    .select()
    .from(deadRecords)
    .where(and(eq(deadRecords.scanId, scanId), eq(deadRecords.mint, mint), isNotNull(deadRecords.deadRule)))
    .limit(1);
  if (!record) return { scan };
  const days = volumeDays(record.liquiditySeries);
  const [receipts, held, rates, dayRates] = await Promise.all([
    getReceipts(db, record.receiptIds),
    heldAtLastTrade(db, scanId, mint),
    lastTradeRates(db, scanId, fiat, mint),
    seriesRates(db, fiat, days.map((d) => d.day)),
  ]);
  const value = recordValue(record, held.get(mint), fiat, rates.get(mint));
  const series = seriesInFiat(days, fiat, dayRates);
  return { scan, found: { scan, record, receipts, held: held.get(mint) ?? null, value, series } };
}
