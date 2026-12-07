// The token's USD unit price at its last trade (M3-09) and the value of a held amount at that price. Pure: the
// recording step fetches, this module picks the price a fetched response states. Never estimated, interpolated or
// carried from another pool: no price → the fact sits in `record_coverage`.
import { formatScaled, parseDecimal } from "../decimal";
import type { PoolTrade, SourcedCandle } from "../market/types";
import type { Fiat } from "../pricing/currencies";
import { toFiat, type FxRate } from "../pricing/fx";
import { POOL_TRADES_FLOOR_MS } from "../pricing/same-block";

/** Where the price comes from: the last trade itself, or the day close of the last-traded pool (before the floor). */
export const LAST_TRADE_PRICE_SOURCES = ["trade", "day_close"] as const;
export type LastTradePriceSource = (typeof LAST_TRADE_PRICE_SOURCES)[number];

export interface LastTradePrice {
  /** Plain non-negative decimal string, USD per whole token. */
  usd: string;
  source: LastTradePriceSource;
  receiptIds: number[];
}

const EXPONENT = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/;

/** A non-negative decimal string in plain notation (CoinGecko may send `1.2e-7`), or null when it is not one. */
export function plainDecimal(text: string): string | null {
  const m = EXPONENT.exec(text);
  if (!m) return /^\d+(\.\d+)?$/.test(text) ? text : null;
  const [, int = "", frac = "", expText = "0"] = m;
  const digits = `${int}${frac}`;
  const point = int.length + Number(expText);
  const raw = point <= 0 ? `0.${"0".repeat(-point)}${digits}` : point >= digits.length ? `${digits}${"0".repeat(point - digits.length)}` : `${digits.slice(0, point)}.${digits.slice(point)}`;
  const d = parseDecimal(raw);
  return formatScaled(d.digits, d.scale);
}

/** The UTC day `YYYY-MM-DD` of a time. */
const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

/** The side of `trade` whose token is `mint`: its USD price, or null when neither side is the mint. */
export function tradeSidePrice(mint: string, trade: PoolTrade): string | null {
  const text = trade.fromToken === mint ? trade.fromPriceUsd : trade.toToken === mint ? trade.toPriceUsd : null;
  return text === null ? null : plainDecimal(text);
}

/**
 * The price at the last trade. On or after 2026-05-01 only the trade's own price (`trades/range`) counts; before it
 * only the close of the last-trade day's candle that was requested for this mint's side (`token=<mint>`).
 */
export function lastTradePrice(
  mint: string,
  lastTradeAt: Date | null,
  trade: PoolTrade | null,
  candles: readonly SourcedCandle[],
): LastTradePrice | null {
  if (!lastTradeAt) return null;
  if (lastTradeAt.getTime() >= POOL_TRADES_FLOOR_MS) {
    const usd = trade ? tradeSidePrice(mint, trade) : null;
    return usd !== null && trade ? { usd, source: "trade", receiptIds: [trade.receiptId] } : null;
  }
  const day = utcDay(lastTradeAt);
  const candle = candles.find((c) => c.token === mint && c.timeframe === "day:1" && utcDay(c.ts) === day);
  const usd = candle ? plainDecimal(candle.close) : null;
  return usd !== null && candle ? { usd, source: "day_close", receiptIds: [candle.receiptId] } : null;
}

/**
 * USD value of a held amount at the last trade's price, exact: raw u64 amount × price ÷ 10^decimals, as a decimal
 * string. Null when the held amount is unknown or negative (the wallet's earlier history is incomplete) or there is no
 * price.
 */
export function valueAtLastTrade(heldRaw: string | null | undefined, decimals: number, priceUsd: string | null | undefined): string | null {
  if (heldRaw === null || heldRaw === undefined || priceUsd === null || priceUsd === undefined) return null;
  if (!/^\d+$/.test(heldRaw) || !Number.isInteger(decimals) || decimals < 0) return null;
  const price = plainDecimal(priceUsd);
  if (price === null) return null;
  const p = parseDecimal(price);
  return formatScaled(BigInt(heldRaw) * p.digits, decimals + p.scale);
}

/** The value at the last trade in the chosen fiat, as the read side shows it (fiat applied at read time, ADR 0005). */
export interface LastTradeValue {
  /** Exact USD value; null when the held amount is unknown or there is no price. */
  usd: string | null;
  fiat: Fiat;
  /** Exact value in `fiat`; null with `usd`, or when no rate is stored within 2 h before the last trade (`fx_gap`). */
  value: string | null;
  /** `ok`, `fx_gap` (no rate for that hour: no fiat value is shown), or null when there is no USD value. */
  fx: "ok" | "fx_gap" | null;
  rateHour: Date | null;
}

/** Held amount × last-trade price, then the hourly FX rate at the last trade (same 2-hour rule as every fiat value). */
export function lastTradeValue(
  held: { raw: string; decimals: number } | null,
  priceUsd: string | null,
  lastTradeAt: Date | null,
  fiat: Fiat,
  rates: readonly FxRate[],
): LastTradeValue {
  const usd = held && lastTradeAt ? valueAtLastTrade(held.raw, held.decimals, priceUsd) : null;
  if (usd === null || !lastTradeAt) return { usd: null, fiat, value: null, fx: null, rateHour: null };
  const v = toFiat(usd, fiat, lastTradeAt, rates);
  return v.ok ? { usd, fiat, value: v.value, fx: "ok", rateHour: v.rateHour } : { usd, fiat, value: null, fx: "fx_gap", rateHour: null };
}
