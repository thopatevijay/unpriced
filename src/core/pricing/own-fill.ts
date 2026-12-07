// own_fill and own_fill_candle_ref (M2-04, ADR 0005): the token's price is the user's own fill, the exact
// ratio of the swap's on-chain trade amounts times a sourced USD price of the reference asset. Only
// `trade` legs enter the ratio: fee, tip, rent and platform-fee legs never do (M2-01 separates them).
import type { Leg, WalletEvent } from "../ledger/types";
import { CANDLE_REF_BOUND } from "./bounds";
import { CANONICAL_SOL_USDC_POOL, isReferenceMint, SOL_MINT } from "./reference-assets";
import { div, mul, toDecimal, toFraction, type Rational } from "./rational";
import { candleUsd, legAmount, legNotes, tradeLegs, tradeUsd, type SourcedUsd } from "./sources";
import type { LegPrice, PriceReceipt, PricingEvidence } from "./types";

/** Significant digits of the stored decimal price; the exact fraction is kept in the receipt. */
export const PRICE_SIGNIFICANT_DIGITS = 30;

export interface PricedLegInput {
  leg: Leg;
  unit: Rational;
  tier: PriceReceipt["tier"];
  src: SourcedUsd;
  role: PriceReceipt["role"];
  pricedFrom: number;
  ratio: Rational | null;
  extraReceiptIds?: readonly number[];
  notes: string[];
  /** Tier receipt fields (M2-05: label, same-block trades, pool choice, inactive market, candle; M2-07: implied, coin price). */
  receiptExtra?: Partial<Pick<PriceReceipt, "label" | "sameBlock" | "poolChoice" | "inactive" | "candle" | "implied" | "coinPrice">>;
  /** Overrides the stored price (inactive_source's $0 "no market"); the receipt keeps `src` as evidence. */
  unitOverride?: Rational;
}

export function pricedLeg(p: PricedLegInput): LegPrice {
  const receiptIds = [p.src.receiptId, ...(p.extraReceiptIds ?? []).filter((id) => id !== p.src.receiptId)];
  const bound = p.src.source === "candle" && p.tier === "own_fill_candle_ref"
    ? { relative: CANDLE_REF_BOUND.relative, status: CANDLE_REF_BOUND.status }
    : null;
  const unit = p.unitOverride ?? p.unit;
  return {
    n: p.leg.n,
    assignment: { tier: p.tier, usdUnitPrice: toDecimal(unit, PRICE_SIGNIFICANT_DIGITS), receiptId: p.src.receiptId, reason: null },
    receipt: {
      tier: p.tier,
      source: p.src.source,
      receiptIds,
      role: p.role,
      pricedFrom: p.pricedFrom,
      sourceMint: p.src.mint,
      sourceUsd: p.src.usdText,
      ratio: p.ratio ? toFraction(p.ratio) : null,
      unitPriceExact: toFraction(unit),
      trade: p.src.trade,
      candle: p.src.candle,
      bound,
      notes: p.notes,
      scaled: null,
      ...p.receiptExtra,
    },
  };
}

/** A two-sided swap of one reference asset against one other token: the shape own fill prices. */
export interface OwnFillShape {
  reference: Leg;
  token: Leg;
}

export function ownFillShape(event: WalletEvent, legs: readonly Leg[]): OwnFillShape | null {
  if (event.kind !== "swap" || event.notes?.multi_asset === true) return null;
  const trades = tradeLegs(legs);
  if (trades.length !== 2) return null;
  const [a, b] = trades as [Leg, Leg];
  if (a.direction === b.direction || a.mint === b.mint) return null;
  const refA = isReferenceMint(a.mint);
  const refB = isReferenceMint(b.mint);
  if (refA === refB) return null;
  return refA ? { reference: a, token: b } : { reference: b, token: a };
}

/** Prices both trade legs from a sourced USD price of the reference leg. */
export function priceOwnFill(event: WalletEvent, shape: OwnFillShape, src: SourcedUsd, tier: PriceReceipt["tier"]): LegPrice[] {
  const ratio = div(legAmount(shape.reference), legAmount(shape.token));
  const token = pricedLeg({
    leg: shape.token, unit: mul(ratio, src.usd), tier, src, role: "token", pricedFrom: shape.reference.n, ratio,
    notes: legNotes(event, shape.token),
  });
  const reference = pricedLeg({
    leg: shape.reference, unit: src.usd, tier, src, role: "reference", pricedFrom: shape.reference.n, ratio: null,
    notes: legNotes(event, shape.reference),
  });
  return [token, reference];
}

/** own_fill: the reference USD is CoinGecko's price for it in this very transaction. */
export function ownFill(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  const shape = ownFillShape(event, legs);
  if (!shape) return [];
  const src = tradeUsd(event, legs, shape.reference.mint, evidence);
  return src ? priceOwnFill(event, shape, src, "own_fill") : [];
}

/** own_fill_candle_ref: SOL's USD from the canonical SOL/USDC candle containing the block time. */
export function ownFillCandleRef(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  const shape = ownFillShape(event, legs);
  if (!shape || shape.reference.mint !== SOL_MINT) return [];
  const src = candleUsd(evidence.referenceCandles, event.blockTime, SOL_MINT, CANONICAL_SOL_USDC_POOL);
  return src ? priceOwnFill(event, shape, src, "own_fill_candle_ref") : [];
}
