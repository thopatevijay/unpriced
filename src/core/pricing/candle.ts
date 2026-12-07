// candle (M2-05): a leg priced on its own from the pool candle that contains the block time. Timeframes are
// tried finest first: second (aggregate 1), then minute (1), then hour (1). The value is the close of that
// candle; the receipt keeps o/h/l/c, the timeframe and why it was used. A candle that does not contain the
// block time is never used (no nearest or stale candle).
//   SOL legs (fee, tip, rent and SOL transfers): the canonical SOL/USDC pool (`referenceCandles`).
//   Other tokens: the pool chosen by pool-choice.ts among `pools[mint]`, with candles from `poolCandles`.
import type { SourcedCandle } from "../market/types";
import type { Leg, WalletEvent } from "../ledger/types";
import { pricedLeg } from "./own-fill";
import { choosePool, orderPools } from "./pool-choice";
import { isPositive, parseDecimal, type Rational } from "./rational";
import { CANONICAL_SOL_USDC_POOL, SOL_MINT } from "./reference-assets";
import { legFacts, type SourcedUsd } from "./sources";
import type { LegPrice, PoolChoiceReceipt, PricingEvidence } from "./types";

/** Timeframes the candle tier tries, finest first (`<timeframe>:<aggregate>`). */
export const CANDLE_TIER_LADDER = [
  { timeframe: "second:1", seconds: 1, why: "the second candle contains the block time" },
  { timeframe: "minute:1", seconds: 60, why: "no second candle contains the block time; the minute candle does" },
  { timeframe: "hour:1", seconds: 3_600, why: "no second or minute candle contains the block time; the hour candle does" },
] as const;

export interface CandleHit {
  candle: SourcedCandle;
  usd: Rational;
  why: string;
}

function bucketStart(at: Date, seconds: number): number {
  const ms = at.getTime();
  const width = seconds * 1000;
  return ms - (((ms % width) + width) % width);
}

function positive(text: string): Rational | null {
  try {
    const v = parseDecimal(text);
    return isPositive(v) ? v : null;
  } catch {
    return null;
  }
}

/** The candle of `pool` that contains `at`, finest timeframe first; null when none does. */
export function candleAt(candles: readonly SourcedCandle[] | undefined, pool: string, at: Date): CandleHit | null {
  for (const rung of CANDLE_TIER_LADDER) {
    const start = bucketStart(at, rung.seconds);
    const hit = (candles ?? [])
      .filter((c) => c.pool === pool && c.timeframe === rung.timeframe && c.ts.getTime() === start)
      .sort((a, b) => a.receiptId - b.receiptId)[0];
    const usd = hit ? positive(hit.close) : null;
    if (hit && usd) return { candle: hit, usd, why: rung.why };
  }
  return null;
}

function priceFromCandle(event: WalletEvent, leg: Leg, hit: CandleHit, poolChoice: PoolChoiceReceipt): LegPrice {
  const c = hit.candle;
  const candle = { pool: c.pool, timeframe: c.timeframe, ts: c.ts.toISOString(), close: c.close, open: c.open, high: c.high, low: c.low, why: hit.why };
  const src: SourcedUsd = { mint: leg.mint, usd: hit.usd, usdText: c.close, source: "candle", receiptId: c.receiptId, trade: null, candle };
  return pricedLeg({
    leg, unit: hit.usd, tier: "candle", src, role: "token", pricedFrom: leg.n, ratio: null,
    notes: legFacts(event, leg), receiptExtra: { candle, poolChoice },
  });
}

/** One leg by candle, or null. */
export function candleForLeg(event: WalletEvent, leg: Leg, evidence: PricingEvidence): LegPrice | null {
  if (leg.mint === SOL_MINT) {
    const hit = candleAt(evidence.referenceCandles, CANONICAL_SOL_USDC_POOL, event.blockTime);
    if (!hit) return null;
    return priceFromCandle(event, leg, hit, { chosen: CANONICAL_SOL_USDC_POOL, reason: "canonical SOL/USDC pool for SOL", rejected: [] });
  }
  const order = orderPools(leg.mint, event.blockTime, evidence.pools?.[leg.mint] ?? [], { needBase: true });
  const chosen = choosePool(order, (pool) => candleAt(evidence.poolCandles, pool.address, event.blockTime), "no candle contains the block time");
  return chosen ? priceFromCandle(event, leg, chosen.found, chosen.receipt) : null;
}

export function candleTier(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  return legs.map((leg) => candleForLeg(event, leg, evidence)).filter((p): p is LegPrice => p !== null);
}
