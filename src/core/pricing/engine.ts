// Pricing engine (M2-04): one PriceAssignment per leg of an event, from the evidence object alone.
// Pure and deterministic: no clock, no randomness, no I/O. Every assignment except needs_review carries
// a receipt; every needs_review carries a reason.
import type { Leg, WalletEvent } from "../ledger/types";
import { impliedFromPricedSide } from "./implied-fill";
import { isScaledUnresolved, scaledLegPricing } from "./scaled";
import { tradeLegs } from "./sources";
import { unpricedReason } from "./reasons";
import { TIER_CHAIN } from "./tiers";
import type { LegPrice, NeedsReviewReason, PricingEvidence } from "./types";

export function needsReview(leg: Leg, reason: NeedsReviewReason): LegPrice {
  return { n: leg.n, assignment: { tier: "needs_review", usdUnitPrice: null, receiptId: null, reason }, receipt: null };
}

/** A swap leaving more than 2 net traded mints (M2-01 flags it `multi_asset`) has no single ratio. */
export function isMultiAsset(event: WalletEvent, legs: readonly Leg[]): boolean {
  if (event.notes?.multi_asset === true) return true;
  return event.kind === "swap" && new Set(tradeLegs(legs).map((l) => l.mint)).size > 2;
}

/**
 * Runs the tier chain over the event's legs. Returns one LegPrice per leg, in leg order. The trade legs
 * of a multi-asset swap go straight to needs_review `multi_asset`; every other leg (fee, tip, rent,
 * platform fee included) goes down the chain, and a leg no tier prices is needs_review.
 */
export function assignPrice(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence = {}): LegPrice[] {
  const done = new Map<number, LegPrice>();
  // A spam event is kept but never priced (M2-05): every leg is needs_review `spam_excluded`.
  if (event.kind === "spam") return legs.map((leg) => needsReview(leg, "spam_excluded"));
  if (isMultiAsset(event, legs)) {
    for (const leg of tradeLegs(legs)) done.set(leg.n, needsReview(leg, "multi_asset"));
  }
  for (const tier of TIER_CHAIN) {
    const pending = legs.filter((l) => !done.has(l.n));
    if (pending.length === 0) break;
    for (const priced of tier.apply(event, pending, evidence)) {
      if (!done.has(priced.n) && pending.some((l) => l.n === priced.n)) done.set(priced.n, priced);
    }
  }
  const final = new Map(legs.map((leg) => [leg.n, finalise(event, leg, done.get(leg.n), evidence)] as const));
  // M2-07 owner decision 1 (#24): a swap leg whose other side is priced is never valued at the dead-token $0.
  for (const p of impliedFromPricedSide(event, legs, final)) {
    const leg = legs.find((l) => l.n === p.n);
    if (leg) final.set(p.n, p.assignment.tier === "implied_fill" ? finalise(event, leg, p, evidence) : p);
  }
  return legs.map((leg) => final.get(leg.n)!);
}

/**
 * Token-2022 ScaledUiAmount legs (M2-09, BL-01 7462032947): CoinGecko quotes them per unscaled unit, so
 * the price stands and the receipt gains the multiplier line and the exact value of the unscaled amount.
 * A scaled leg whose multiplier is unknown (or unsourced) gets no price: needs_review `scaled_token`.
 */
function finalise(event: WalletEvent, leg: Leg, priced: LegPrice | undefined, evidence: PricingEvidence): LegPrice {
  if (!priced || priced.assignment.tier === "needs_review") {
    if (priced?.assignment.reason === "multi_asset") return priced;
    return needsReview(leg, isScaledUnresolved(event, leg) ? "scaled_token" : unpricedReason(event, leg, evidence));
  }
  const scaled = scaledLegPricing(event, leg, priced.assignment.usdUnitPrice);
  if (scaled.kind === "not_scaled" || !priced.receipt) return priced;
  if (scaled.kind === "needs_review") return needsReview(leg, scaled.reason);
  return { ...priced, receipt: { ...priced.receipt, scaled: { ...scaled.receipt, usdValue: scaled.usdValue } } };
}
