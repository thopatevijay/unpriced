// The pricing evidence the eval hands the product's engine (M2-08): built from the ground-truth recordings
// through the market adapter's own zod schemas and mappers, exactly as M2-06 will build it from live calls.
// Each recorded file gets a stand-in receipt id (its index + 1000). No network.
//
// New evidence kinds (M2-05's pool trades, token pools, pool candles) are added here, in `evidenceFor`, so
// the tiers that read them are scored by the same eval with no other change.
import { basename } from "node:path";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import type { PoolTrade, SourcedCandle, WalletTrade } from "@/core/market/types";
import { COIN_REFERENCE_IDS } from "@/core/pricing/stable-reference";
import type { CoinPricePoint, LiquidityEvidence, PoolEvidence, PricingEvidence } from "@/core/pricing/types";
import { readJson, type GtManifest } from "./dataset";

export interface RecordedEvidence {
  trades: WalletTrade[];
  /** Reference candles by bucket start (unix seconds), second and minute together. */
  candlesByBucket: Map<number, SourcedCandle[]>;
  /** Each recorded mint's top pool (the first of `tokenPools`, as M2-06 takes it) for `implied_fill`. */
  liquidity: Record<string, LiquidityEvidence>;
  /** Every recorded pool of each mint (inactive and bonding-curve included), for M2-05's pool choice. */
  pools: Record<string, PoolEvidence[]>;
  /** Token-pool candles (second, minute, hour) for M2-05's `candle` tier. */
  poolCandles: SourcedCandle[];
  /** Pool trades in the ±60 s windows around the legs M2-05's `same_block` can price. */
  poolTrades: PoolTrade[];
  /** USDC/USDT hourly coin price points (M2-07, ADR 0014) for `stable_reference`. */
  coinPrices: CoinPricePoint[];
}

const tfOf = (path: string): "second" | "minute" | "hour" =>
  path.endsWith("-minute.json") ? "minute" : path.endsWith("-hour.json") ? "hour" : "second";

export function loadEvidence(manifest: GtManifest): RecordedEvidence {
  let receipt = 1000;
  const trades: WalletTrade[] = [];
  for (const w of manifest.wallets) {
    for (const path of w.coingecko) {
      const id = receipt++;
      trades.push(...s.walletTradesResponse.parse(readJson(path)).data.map((row) => m.toWalletTrade(row, id)));
    }
  }
  const candlesByBucket = new Map<number, SourcedCandle[]>();
  for (const path of manifest.referenceCandles) {
    const id = receipt++;
    const candles = m.toCandles(s.ohlcvResponse.parse(readJson(path)), manifest.referencePool, `${tfOf(basename(path))}:1`, id);
    for (const c of candles) {
      const key = c.ts.getTime() / 1000;
      candlesByBucket.set(key, [...(candlesByBucket.get(key) ?? []), c]);
    }
  }
  const liquidity: Record<string, LiquidityEvidence> = {};
  const pools: Record<string, PoolEvidence[]> = {};
  for (const path of manifest.tokenPools) {
    const id = receipt++;
    const parsed = s.tokenPoolsResponse.safeParse(readJson(path));
    const list = parsed.success ? m.toTokenPools(parsed.data, id) : [];
    const top = list[0];
    const mint = /token-pools-([^/]+)\.json$/.exec(path)?.[1];
    if (mint && list.length) pools[mint] = list;
    if (top?.reserveUsd && mint) liquidity[mint] = { pool: top.address, reserveUsd: top.reserveUsd, receiptId: id };
  }
  const poolCandles: SourcedCandle[] = [];
  for (const path of manifest.poolCandles ?? []) {
    const id = receipt++;
    const pool = /ohlcv-pool-([1-9A-HJ-NP-Za-km-z]+)-\d+-(second|minute|hour)\.json$/.exec(path);
    if (!pool?.[1]) continue;
    poolCandles.push(...m.toCandles(s.ohlcvResponse.parse(readJson(path)), pool[1], `${tfOf(basename(path))}:1`, id));
  }
  const poolTrades: PoolTrade[] = [];
  for (const path of manifest.poolTrades ?? []) {
    const id = receipt++;
    const pool = /pool-trades-([1-9A-HJ-NP-Za-km-z]+)-\d+-p\d+\.json$/.exec(path)?.[1];
    if (!pool) continue;
    poolTrades.push(...s.poolTradesRangeResponse.parse(readJson(path)).data.map((row) => m.toPoolTrade(row, pool, id)));
  }
  const mintOf = Object.fromEntries(Object.entries(COIN_REFERENCE_IDS).map(([mint, id]) => [id, mint]));
  const coinPrices: CoinPricePoint[] = [];
  for (const path of manifest.coinCharts ?? []) {
    const id = receipt++;
    const coinId = /coin-chart-([a-z0-9-]+?)-\d+-\d+\.json$/.exec(path)?.[1];
    const mint = coinId ? mintOf[coinId] : undefined;
    if (!coinId || !mint) continue;
    const chart = m.toMarketChart(s.marketChartRangeResponse.parse(readJson(path)), coinId, "usd", id);
    coinPrices.push(...chart.prices.map((p) => ({ mint, coinId, ts: p.ts, usd: p.value, receiptId: id })));
  }
  return { trades, candlesByBucket, liquidity, pools, poolCandles, poolTrades, coinPrices };
}

/** The evidence for one event: its own trades and the reference candles whose bucket holds its block time. */
export function evidenceFor(rec: RecordedEvidence, signature: string, blockTime: number): PricingEvidence {
  const buckets = [blockTime, blockTime - (blockTime % 60), blockTime - (blockTime % 3600)];
  const referenceCandles = [...new Set(buckets)].flatMap((b) => rec.candlesByBucket.get(b) ?? []);
  return {
    trades: rec.trades.filter((t) => t.txSignature === signature),
    referenceCandles,
    liquidity: rec.liquidity,
    pools: rec.pools,
    poolCandles: rec.poolCandles,
    poolTrades: rec.poolTrades,
    coinPrices: rec.coinPrices,
  };
}

/** The same evidence without any trade of the transaction: what `own_fill_candle_ref` alone would price. */
export function withoutTrades(e: PricingEvidence): PricingEvidence {
  return { ...e, trades: [], cachedTrades: [] };
}
