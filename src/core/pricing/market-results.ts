// What a planned CoinGecko request returned (M2-06), as the price step stores it per scan: normalised domain
// values, trimmed to the scan's event times, never a raw body. `evidenceIndex` turns the stored results into
// the per-event `PricingEvidence` the engine reads. Pure.
import type { WalletEvent } from "../ledger/types";
import type { CachedTradePrice, PoolTrade, SourcedCandle, TokenPool, TokenPrice, WalletTrade } from "../market/types";
import { orderPools } from "./pool-choice";
import type { CandleRung, DoneRequest, MarketRequest } from "./plan-requests";
import { RUNG_SECONDS } from "./plan-requests";
import { CANONICAL_SOL_USDC_POOL } from "./reference-assets";
import { SAME_BLOCK_WINDOW_MS } from "./same-block";
import { STABLE_MAX_AGE_MS } from "./stable-reference";
import type { CoinPricePoint, HistoryGap, LiquidityEvidence, PoolEvidence, PricingEvidence } from "./types";

export type MarketPayload =
  | { kind: "wallet_trades"; trades: WalletTrade[] }
  | { kind: "token_pools"; pools: TokenPool[] }
  | { kind: "ohlcv"; candles: SourcedCandle[]; /** CoinGecko returned no candle at all (before trimming). */ empty?: boolean }
  | { kind: "pool_trades"; trades: PoolTrade[] }
  | { kind: "token_prices"; prices: TokenPrice[] }
  | { kind: "coin_chart"; points: CoinPricePoint[] };

/** `ok: false`: the request failed after retries or got an error status (`httpStatus`, null when none was received). */
export type MarketResult =
  | { request: MarketRequest; ok: true; data: MarketPayload }
  | { request: MarketRequest; ok: false; error: string; httpStatus: number | null };

/** A 4xx is CoinGecko's answer (no such token, nothing there); anything else that failed is missing evidence. */
export function isAnswer(result: MarketResult): boolean {
  return result.ok || (result.httpStatus !== null && result.httpStatus >= 400 && result.httpStatus < 500 && result.httpStatus !== 429);
}

export function toDone(results: readonly MarketResult[]): DoneRequest[] {
  return results.map((r) => ({ request: r.request, ok: isAnswer(r) }));
}

const bucket = (ms: number, seconds: number): number => ms - (ms % (seconds * 1000));
const RUNGS = Object.entries(RUNG_SECONDS) as [CandleRung, number][];

/** Keeps the candles whose bucket contains one of `times` (ms): all the engine can use. */
export function trimCandles(candles: readonly SourcedCandle[], timesMs: readonly number[], rung: CandleRung): SourcedCandle[] {
  const wanted = new Set(timesMs.map((t) => bucket(t, RUNG_SECONDS[rung])));
  return candles.filter((c) => wanted.has(c.ts.getTime()));
}

/** Keeps the coin price points stable_reference can use for one of `timesMs`: at or before it, at most 2 h older. */
export function trimCoinPoints(points: readonly CoinPricePoint[], timesMs: readonly number[]): CoinPricePoint[] {
  const sorted = [...timesMs].sort((a, b) => a - b);
  return points.filter((p) => {
    const ts = p.ts.getTime();
    // The first event time at or after the point; the point is usable when it is within the max age.
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid]! < ts) lo = mid + 1;
      else hi = mid;
    }
    const t = sorted[lo];
    return t !== undefined && t - ts <= STABLE_MAX_AGE_MS;
  });
}

export interface EvidenceIndex {
  evidenceFor(event: WalletEvent, budgetExhausted?: boolean): PricingEvidence;
  poolsOf(mint: string): readonly PoolEvidence[] | undefined;
  /** Mints CoinGecko answered with no pool and no price: "no market" (the spam rule's market half). */
  hasNoMarket(mint: string): boolean;
}

interface Collected {
  trades: Map<string, WalletTrade[]>;
  candles: Map<number, SourcedCandle[]>;
  poolTrades: PoolTrade[];
  pools: Record<string, PoolEvidence[]>;
  prices: Record<string, TokenPrice>;
  coinPoints: CoinPricePoint[];
  answeredPools: Set<string>;
  requestedPools: Set<string>;
}

function collect(results: readonly MarketResult[]): Collected {
  const c: Collected = { trades: new Map(), candles: new Map(), poolTrades: [], pools: {}, prices: {}, coinPoints: [], answeredPools: new Set(), requestedPools: new Set() };
  for (const r of results) {
    if (r.request.kind === "token_pools") c.requestedPools.add(r.request.mint);
    if (r.request.kind === "token_pools" && isAnswer(r)) c.answeredPools.add(r.request.mint);
    if (!r.ok) continue;
    const d = r.data;
    if (d.kind === "wallet_trades") for (const t of d.trades) c.trades.set(t.txSignature, [...(c.trades.get(t.txSignature) ?? []), t]);
    if (d.kind === "ohlcv") for (const k of d.candles) c.candles.set(k.ts.getTime(), [...(c.candles.get(k.ts.getTime()) ?? []), k]);
    if (d.kind === "pool_trades") c.poolTrades.push(...d.trades);
    if (d.kind === "token_pools" && r.request.kind === "token_pools") c.pools[r.request.mint] = d.pools;
    if (d.kind === "token_prices") for (const p of d.prices) c.prices[p.mint] = p;
    if (d.kind === "coin_chart") c.coinPoints.push(...d.points);
  }
  c.poolTrades.sort((a, b) => a.blockTime.getTime() - b.blockTime.getTime());
  return c;
}

/** First index of a trade at or after `ms` (the array is sorted by block time). */
function lowerBound(trades: readonly PoolTrade[], ms: number): number {
  let lo = 0;
  let hi = trades.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (trades[mid]!.blockTime.getTime() < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function tradesNear(trades: readonly PoolTrade[], ms: number): PoolTrade[] {
  const out: PoolTrade[] = [];
  for (let i = lowerBound(trades, ms - SAME_BLOCK_WINDOW_MS); i < trades.length && trades[i]!.blockTime.getTime() <= ms + SAME_BLOCK_WINDOW_MS; i++) out.push(trades[i]!);
  return out;
}

function liquidityOf(pools: Record<string, PoolEvidence[]>): Record<string, LiquidityEvidence> {
  const out: Record<string, LiquidityEvidence> = {};
  for (const [mint, list] of Object.entries(pools)) {
    const top = list[0];
    if (top?.reserveUsd) out[mint] = { pool: top.address, reserveUsd: top.reserveUsd, receiptId: top.receiptId };
  }
  return out;
}

/** implied_fill's token candles: those of the first base-token pool (pool-choice order) with a candle at the time. */
function tokenCandles(c: Collected, at: Date, candles: readonly SourcedCandle[]): Record<string, SourcedCandle[]> {
  const out: Record<string, SourcedCandle[]> = {};
  for (const [mint, pools] of Object.entries(c.pools)) {
    for (const p of orderPools(mint, at, pools, { needBase: true }).ordered) {
      const hit = candles.filter((k) => k.pool === p.address && (k.timeframe === "second:1" || k.timeframe === "minute:1"));
      if (hit.length > 0) {
        out[mint] = hit;
        break;
      }
    }
  }
  return out;
}

export function evidenceIndex(
  results: readonly MarketResult[],
  extra: { cachedTrades?: ReadonlyMap<string, CachedTradePrice>; historyGaps?: readonly HistoryGap[] } = {},
): EvidenceIndex {
  const c = collect(results);
  const liquidity = liquidityOf(c.pools);
  return {
    evidenceFor(event, budgetExhausted = false) {
      const ms = event.blockTime.getTime();
      const candles = [...new Set(RUNGS.map(([, s]) => bucket(ms, s)))].flatMap((b) => c.candles.get(b) ?? []);
      const cached = extra.cachedTrades?.get(event.signature);
      return {
        trades: c.trades.get(event.signature) ?? [],
        cachedTrades: cached ? [cached] : [],
        referenceCandles: candles.filter((k) => k.pool === CANONICAL_SOL_USDC_POOL),
        poolCandles: candles.filter((k) => k.pool !== CANONICAL_SOL_USDC_POOL),
        tokenCandles: tokenCandles(c, event.blockTime, candles),
        liquidity,
        pools: c.pools,
        poolTrades: tradesNear(c.poolTrades, ms),
        tokenPrices: c.prices,
        coinPrices: c.coinPoints.filter((p) => p.ts.getTime() <= ms && ms - p.ts.getTime() <= STABLE_MAX_AGE_MS),
        historyGaps: extra.historyGaps ?? [],
        budgetExhausted,
      };
    },
    poolsOf: (mint) => (c.requestedPools.has(mint) ? (c.pools[mint] ?? []) : undefined),
    hasNoMarket: (mint) => c.answeredPools.has(mint) && (c.pools[mint]?.length ?? 0) === 0 && !c.prices[mint]?.usd,
  };
}
