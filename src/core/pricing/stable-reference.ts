// stable_reference (M2-07, ADR 0014): a USDC or USDT leg is priced from CoinGecko's own hourly price of the coin
// (`/coins/{id}/market_chart/range`, vs USD), never from a pool and never a hard-coded $1. The point used is the
// last one at or before the block time, and at most STABLE_MAX_AGE_MS older (the FX rule); a later point is never
// used. Identified by mint only (token metadata is attacker-controlled).
import type { Leg, WalletEvent } from "../ledger/types";
import { pricedLeg } from "./own-fill";
import { isPositive, parseDecimal, type Rational } from "./rational";
import { USDC_MINT, USDT_MINT } from "./reference-assets";
import { legFacts, type SourcedUsd } from "./sources";
import type { CoinPricePoint, LegPrice, PricingEvidence } from "./types";

/** CoinGecko coin ids of the reference stablecoins, by mint (verified 2026-12-07 with `/coins/solana/contract/{mint}`). */
export const STABLE_COIN_IDS: Readonly<Record<string, string>> = { [USDC_MINT]: "usd-coin", [USDT_MINT]: "tether" };

export const isStableMint = (mint: string): boolean => mint in STABLE_COIN_IDS;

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

/** One leg by stable_reference, or null (not a reference stablecoin, or no point covers the time). */
export function stableForLeg(event: WalletEvent, leg: Leg, evidence: PricingEvidence): LegPrice | null {
  if (!isStableMint(leg.mint)) return null;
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

export function stableReference(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  return legs.map((leg) => stableForLeg(event, leg, evidence)).filter((p): p is LegPrice => p !== null);
}
