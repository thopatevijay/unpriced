// Normalised market cache (ADR 0006, architecture §7). Only parsed values are stored (candles, trade
// prices), never a raw body, and each keeps the receipt of the response it came from. A cached value is
// used only when it was immutable at fetch time: its data is older than 3 days at `fetched_at`.
import { and, between, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { upsertCandles, upsertTradePrices, type AnyDb } from "@/adapters/db";
import { ohlcCache, ohlcCacheWindows, tradePriceCache } from "@/db/schema";
import type { CachedTradePrice, SourcedCandle, WalletTrade } from "@/core/market/types";

export const IMMUTABLE_AFTER_MS = 3 * 86_400_000;

/** True when data stamped `dataEnd` was older than 3 days when fetched at `fetchedAt`. */
export function isImmutable(dataEnd: Date, fetchedAt: Date): boolean {
  return dataEnd.getTime() <= fetchedAt.getTime() - IMMUTABLE_AFTER_MS;
}

export interface OhlcWindowKey {
  pool: string;
  /** `<timeframe>:<aggregate>`, as in `ohlc_cache.timeframe`. */
  timeframe: string;
  /** The side the candles price (`ohlc_cache.token`): `base`, `quote` or a token address. */
  token: string;
  beforeTs: Date;
  limit: number;
  /** Seconds per candle: the window's data ends one candle after `beforeTs`. */
  candleSeconds: number;
}

/** The cached answer to exactly this OHLCV request, if it was immutable when fetched; else null. */
export async function readOhlcWindow(db: AnyDb, key: OhlcWindowKey): Promise<SourcedCandle[] | null> {
  const w = ohlcCacheWindows;
  const [win] = await db
    .select()
    .from(w)
    .where(
      and(
        eq(w.pool, key.pool),
        eq(w.timeframe, key.timeframe),
        eq(w.token, key.token),
        eq(w.beforeTs, key.beforeTs),
        eq(w.limit, key.limit),
        sql`${w.beforeTs} + make_interval(secs => ${key.candleSeconds}) <= ${w.fetchedAt} - interval '3 days'`,
      ),
    )
    .limit(1);
  if (!win) return null;
  if (win.candleCount === 0) return [];
  if (!win.oldestTs || !win.newestTs) return null;
  const rows = await db
    .select()
    .from(ohlcCache)
    .where(
      and(eq(ohlcCache.pool, key.pool), eq(ohlcCache.timeframe, key.timeframe), eq(ohlcCache.token, key.token), between(ohlcCache.ts, win.oldestTs, win.newestTs)),
    )
    .orderBy(desc(ohlcCache.ts));
  if (rows.length !== win.candleCount) return null; // overlapping fetches disagree: re-fetch
  return rows.map((r) => ({
    pool: r.pool,
    timeframe: r.timeframe,
    ts: r.ts,
    open: r.open,
    high: r.high,
    low: r.low,
    close: r.close,
    volume: r.volume,
    // A base-side candle carries no `token` (as before M3-09); any other side names it.
    ...(r.token === "base" ? {} : { token: r.token }),
    receiptId: win.receiptId,
  }));
}

/** Stores the candles, then the window row that makes them a complete answer (never the reverse). */
export async function writeOhlcWindow(
  db: AnyDb,
  key: OhlcWindowKey,
  candles: readonly SourcedCandle[],
  receiptId: number,
  fetchedAt: Date,
): Promise<void> {
  await upsertCandles(
    db,
    candles.map((c) => ({ pool: c.pool, timeframe: c.timeframe, token: key.token, ts: c.ts, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })),
  );
  const times = candles.map((c) => c.ts.getTime());
  const update = {
    candleCount: candles.length,
    oldestTs: times.length ? new Date(Math.min(...times)) : null,
    newestTs: times.length ? new Date(Math.max(...times)) : null,
    receiptId,
    fetchedAt,
  };
  await db
    .insert(ohlcCacheWindows)
    .values({ pool: key.pool, timeframe: key.timeframe, token: key.token, beforeTs: key.beforeTs, limit: key.limit, ...update })
    .onConflictDoUpdate({
      target: [ohlcCacheWindows.pool, ohlcCacheWindows.timeframe, ohlcCacheWindows.token, ohlcCacheWindows.beforeTs, ohlcCacheWindows.limit],
      set: update,
    });
}

/**
 * Caches the USD prices of single-hop, non-anomalous trades that were older than 3 days at fetch, with the
 * mints they price, so a cached row answers exactly as the live trade would (sources.ts). A multi-hop route has
 * one row per hop under one signature; the cache is keyed by signature, so those are not cached.
 */
export async function writeTradePrices(db: AnyDb, trades: readonly WalletTrade[], fetchedAt: Date): Promise<number> {
  const bySig = new Map<string, WalletTrade[]>();
  for (const t of trades) bySig.set(t.txSignature, [...(bySig.get(t.txSignature) ?? []), t]);
  const rows = [...bySig.values()]
    .filter((hops) => hops.length === 1 && !hops[0]!.anomalous && isImmutable(hops[0]!.blockTime, fetchedAt))
    .map(([t]) => ({
      txSignature: t!.txSignature,
      pool: t!.pool,
      block: t!.block,
      fromToken: t!.fromToken,
      toToken: t!.toToken,
      fromTokenUsd: t!.fromPriceUsd,
      toTokenUsd: t!.toPriceUsd,
      receiptId: t!.receiptId,
    }));
  await upsertTradePrices(db, rows);
  return rows.length;
}

/** Rows written before migration 0008 carry no mints: they cannot be matched to a leg, so they are not read. */
export async function readTradePrices(db: AnyDb, signatures: readonly string[]): Promise<Map<string, CachedTradePrice>> {
  const out = new Map<string, CachedTradePrice>();
  if (signatures.length === 0) return out;
  const t = tradePriceCache;
  const rows = await db
    .select()
    .from(t)
    .where(and(inArray(t.txSignature, [...signatures]), isNotNull(t.fromToken), isNotNull(t.toToken)));
  for (const r of rows) {
    if (r.fromToken === null || r.toToken === null) continue;
    out.set(r.txSignature, {
      txSignature: r.txSignature,
      pool: r.pool,
      block: r.block,
      fromToken: r.fromToken,
      toToken: r.toToken,
      fromTokenUsd: r.fromTokenUsd,
      toTokenUsd: r.toTokenUsd,
      receiptId: r.receiptId,
    });
  }
  return out;
}
