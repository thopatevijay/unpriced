// The ordered tier chain (M2-04, ADR 0005): own_fill > own_fill_candle_ref > implied_fill > (M2-07, ADR 0014:
// stable_reference >) (M2-05: same_block > candle > (M3-10, ADR 0015: stable_reference for SOL >) inactive_source) > needs_review. The first tier that prices a leg wins;
// a tier returns no price rather than a weak one, so the next tier gets its turn.
import type { Leg, WalletEvent } from "../ledger/types";
import { candleTier } from "./candle";
import { impliedFill } from "./implied-fill";
import { inactiveSource } from "./inactive-source";
import { ownFill, ownFillCandleRef } from "./own-fill";
import { sameBlock } from "./same-block";
import { solCoinReference, stableReference } from "./stable-reference";
import type { LegPrice, PriceTier, PricingEvidence } from "./types";

export interface Tier {
  name: Exclude<PriceTier, "needs_review">;
  /**
   * Prices what it can among `legs` (the legs still unpriced) and returns one LegPrice per leg it
   * priced; the rest go down the chain. Swap tiers price both trade legs together or neither.
   */
  apply(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[];
}

export const TIER_CHAIN: readonly Tier[] = [
  { name: "own_fill", apply: ownFill },
  { name: "own_fill_candle_ref", apply: ownFillCandleRef },
  { name: "implied_fill", apply: impliedFill },
  // M2-07 (ADR 0014): USDC/USDT legs from CoinGecko's hourly coin price, before any pool-based tier.
  { name: "stable_reference", apply: stableReference },
  // M2-05: legs priced on their own (transfers, airdrops, fee/tip/rent legs, and swap legs no swap tier priced).
  { name: "same_block", apply: sameBlock },
  { name: "candle", apply: candleTier },
  // M3-10 (ADR 0015): a SOL leg no earlier tier priced (no canonical candle: every SOL leg before May 2026), from
  // CoinGecko's hourly SOL price. Same tier as USDC/USDT; it never replaces a tier that priced the leg from the block.
  { name: "stable_reference", apply: solCoinReference },
  { name: "inactive_source", apply: inactiveSource },
];
