// stable_reference (M2-07, ADR 0014): a USDC or USDT leg is priced from CoinGecko's own hourly price of the coin
// (`/coins/{id}/market_chart/range`, vs USD), never from a pool and never a hard-coded $1. The point used is the
// last one at or before the block time, and at most STABLE_MAX_AGE_MS older (the FX rule); a later point is never
// used. Identified by mint only (token metadata is attacker-controlled).
// M3-10 (ADR 0015): the same tier prices SOL from `/coins/solana/market_chart/range` when no earlier tier, the
// canonical SOL/USDC candle included, priced the leg (every SOL leg before SOL_CANDLE_FLOOR_MS); it runs after `candle`.
import type { Leg, WalletEvent } from "../ledger/types";
import { pricedLeg } from "./own-fill";
import { isPositive, parseDecimal, type Rational } from "./rational";
import { SOL_MINT, USDC_MINT, USDT_MINT } from "./reference-assets";
import { legFacts, type SourcedUsd } from "./sources";
import type { CoinPricePoint, LegPrice, PricingEvidence } from "./types";

/** CoinGecko coin ids of the reference stablecoins, by mint (verified 2026-12-07 with `/coins/solana/contract/{mint}`). */
export const STABLE_COIN_IDS: Readonly<Record<string, string>> = { [USDC_MINT]: "usd-coin", [USDT_MINT]: "tether" };

export const isStableMint = (mint: string): boolean => mint in STABLE_COIN_IDS;

/** SOL's CoinGecko coin id: the FX table's coin (ADR 0015). */
export const SOL_COIN_ID = "solana";

/** Every coin this tier prices, by mint: the stablecoins and SOL (ADR 0014, ADR 0015). */
export const COIN_REFERENCE_IDS: Readonly<Record<string, string>> = { ...STABLE_COIN_IDS, [SOL_MINT]: SOL_COIN_ID };

/**
 * The canonical SOL/USDC pool serves no candle before this time (BL-01 7468402451, recorded 2026-12-07): a SOL leg
 * before it is priced from the coin chart, and the planner asks the pool for no candles (ADR 0015).
 */
export const SOL_CANDLE_FLOOR_MS = 1_777_590_000_000; // 2026-04-30T23:00:00Z

/** A point applies up to 2 h after its time, as an FX rate does (`FX_MAX_AGE_MS`). */
export const STABLE_MAX_AGE_MS = 2 * 3_600_000;

function positive(text: string): Rational | null {
  try {
    const v = parseDecimal(text);
    return isPositive(v) ? v : null;
  } catch {
    return null;
  }
}

/** The last point of `mint` at or before `at`, at most STABLE_MAX_AGE_MS older; ties go to the lower receipt id. */
export function stablePointAt(points: readonly CoinPricePoint[] | undefined, mint: string, at: Date): CoinPricePoint | null {
  const t = at.getTime();
  let best: CoinPricePoint | null = null;
  for (const p of points ?? []) {
    const ts = p.ts.getTime();
    if (p.mint !== mint || ts > t || t - ts > STABLE_MAX_AGE_MS || positive(p.usd) === null) continue;
    if (!best || ts > best.ts.getTime() || (ts === best.ts.getTime() && p.receiptId < best.receiptId)) best = p;
  }
  return best;
}

/** One leg of a reference coin (USDC, USDT or SOL) from its hourly point, or null (no point covers the time). */
function coinPriceForLeg(event: WalletEvent, leg: Leg, evidence: PricingEvidence): LegPrice | null {
  const point = stablePointAt(evidence.coinPrices, leg.mint, event.blockTime);
  const usd = point ? positive(point.usd) : null;
  if (!point || !usd) return null;
  const src: SourcedUsd = { mint: leg.mint, usd, usdText: point.usd, source: "coin_price", receiptId: point.receiptId, trade: null, candle: null };
  return pricedLeg({
    leg, unit: usd, tier: "stable_reference", src, role: "token", pricedFrom: leg.n, ratio: null,
    notes: legFacts(event, leg),
    receiptExtra: { coinPrice: { coinId: point.coinId, vsCurrency: "usd", interval: "hourly", pointAt: point.ts.toISOString() } },
  });
}

/** One leg by stable_reference, or null (not a reference stablecoin, or no point covers the time). */
export function stableForLeg(event: WalletEvent, leg: Leg, evidence: PricingEvidence): LegPrice | null {
  return isStableMint(leg.mint) ? coinPriceForLeg(event, leg, evidence) : null;
}

/** One SOL leg by stable_reference (ADR 0015), or null (not SOL, or no point covers the time). */
export function solCoinForLeg(event: WalletEvent, leg: Leg, evidence: PricingEvidence): LegPrice | null {
  return leg.mint === SOL_MINT ? coinPriceForLeg(event, leg, evidence) : null;
}

type LegPricer = (event: WalletEvent, leg: Leg, evidence: PricingEvidence) => LegPrice | null;
const each = (f: LegPricer) => (event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] =>
  legs.map((leg) => f(event, leg, evidence)).filter((p): p is LegPrice => p !== null);

/** USDC and USDT legs (ADR 0014): after implied_fill, before the pool tiers. */
export const stableReference = each(stableForLeg);

/** SOL legs no earlier tier priced (ADR 0015): after `candle`, so a canonical candle or a same-block trade always wins. */
export const solCoinReference = each(solCoinForLeg);
