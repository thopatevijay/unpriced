import { sql } from "drizzle-orm";
import { fxHourly, ohlcCache, receipts, tradePriceCache, type NewTradePriceRow } from "@/db/schema";
import type { Candle, FxHourly, Receipt } from "@/core/market/types";
import type { AnyDb } from "./types";

/**
 * Upserts a receipt on its natural key `(endpoint, response_sha256, params)` and returns its id, so a
 * re-run step reuses the existing receipt. The caller guarantees `params` holds no key.
 */
export async function upsertReceipt(db: AnyDb, receipt: Omit<Receipt, "id">): Promise<number> {
  const [row] = await db
    .insert(receipts)
    .values(receipt)
    .onConflictDoUpdate({
      target: [receipts.endpoint, receipts.responseSha256, receipts.params],
      set: { endpoint: sql`excluded.endpoint` },
    })
    .returning({ id: receipts.id });
  if (!row) throw new Error("upsertReceipt: no row returned");
  return row.id;
}

/**
 * Upserts hourly FX on `(fiat, hour)`. An hour older than 3 days is immutable (CoinGecko revises up to
 * 2 days back): the conflict update applies only to recent hours.
 */
export async function upsertFxHourly(db: AnyDb, items: readonly FxHourly[]): Promise<void> {
  if (items.length === 0) return;
  await db
    .insert(fxHourly)
    .values([...items])
    .onConflictDoUpdate({
      target: [fxHourly.fiat, fxHourly.hour],
      set: {
        usdToFiat: sql`excluded.usd_to_fiat`,
        sourcePath: sql`excluded.source_path`,
        sourceParams: sql`excluded.source_params`,
        fetchedAt: sql`now()`,
      },
      setWhere: sql`${fxHourly.hour} > now() - interval '3 days'`,
    });
}

/**
 * Upserts candles on `(pool, timeframe, ts)`. A cached candle older than 3 days is immutable
 * (architecture §7): the conflict update applies only to recent candles.
 */
export async function upsertCandles(db: AnyDb, items: readonly Candle[]): Promise<void> {
  if (items.length === 0) return;
  await db
    .insert(ohlcCache)
    .values([...items])
    .onConflictDoUpdate({
      target: [ohlcCache.pool, ohlcCache.timeframe, ohlcCache.token, ohlcCache.ts],
      set: {
        open: sql`excluded.o`,
        high: sql`excluded.h`,
        low: sql`excluded.l`,
        close: sql`excluded.c`,
        volume: sql`excluded.v`,
        fetchedAt: sql`now()`,
      },
      setWhere: sql`${ohlcCache.ts} > now() - interval '3 days'`,
    });
}

export async function upsertTradePrices(db: AnyDb, items: readonly NewTradePriceRow[]): Promise<void> {
  if (items.length === 0) return;
  await db
    .insert(tradePriceCache)
    .values([...items])
    .onConflictDoUpdate({
      target: tradePriceCache.txSignature,
      set: {
        pool: sql`excluded.pool`,
        block: sql`excluded.block`,
        fromTokenUsd: sql`excluded.from_token_usd`,
        toTokenUsd: sql`excluded.to_token_usd`,
        receiptId: sql`excluded.receipt_id`,
        fetchedAt: sql`now()`,
      },
    });
}
