// implied_fill (M2-04, ADR 0005): a swap of two tokens with no reference asset priced by own fill. The
// more liquid leg (higher `reserve_in_usd` among the liquidity passed in) is priced from this
// transaction's CoinGecko trade, else from its pool's candle at the block time; the other leg follows
// from the exact ratio, so derived price × derived amount equals the liquid leg's value exactly.
// M2-07 owner decisions (#24): the leg priced first carries the tier that really priced it (`own_fill` from
// this transaction's trade, `candle` from its pool's candle); only the derived leg is `implied_fill`, and its
// receipt points to the first. A swap leg whose other side is priced is never valued at the dead-token $0:
// it is derived from the priced side the same way (`impliedFromPricedSide`).
import type { Leg, WalletEvent } from "../ledger/types";
import { NO_MARKET_LABEL } from "./inactive-source";
import { cmp, div, isPositive, mul, parseDecimal, rational, toFraction, type Rational } from "./rational";
import { candleUsd, legAmount, legNotes, tradeLegs, tradeUsd, type SourcedUsd } from "./sources";
import { pricedLeg } from "./own-fill";
import type { ImpliedReceipt, LegPrice, LiquidityEvidence, PricingEvidence } from "./types";

interface Candidate {
  leg: Leg;
  other: Leg;
  liquidity: LiquidityEvidence;
}

/** Legs with liquidity, most liquid first; ties go to the lower mint so the choice is deterministic. */
function candidates(a: Leg, b: Leg, evidence: PricingEvidence): Candidate[] {
  const out: Candidate[] = [];
  for (const [leg, other] of [[a, b], [b, a]] as const) {
    const liquidity = evidence.liquidity?.[leg.mint];
    if (!liquidity) continue;
    try {
      parseDecimal(liquidity.reserveUsd);
    } catch {
      continue;
    }
    out.push({ leg, other, liquidity });
  }
  return out.sort((x, y) => {
    const order = cmp(parseDecimal(y.liquidity.reserveUsd), parseDecimal(x.liquidity.reserveUsd));
    return order !== 0 ? order : x.leg.mint < y.leg.mint ? -1 : x.leg.mint > y.leg.mint ? 1 : 0;
  });
}

/** The two trade legs of a two-sided swap of two different mints, or null. */
function swapPair(event: WalletEvent, legs: readonly Leg[]): [Leg, Leg] | null {
  if (event.kind !== "swap" || event.notes?.multi_asset === true) return null;
  const trades = tradeLegs(legs);
  if (trades.length !== 2) return null;
  const [a, b] = trades as [Leg, Leg];
  return a.direction === b.direction || a.mint === b.mint ? null : [a, b];
}

type FirstTier = NonNullable<ImpliedReceipt["pricedFirstTier"]>;

/** The derived leg: the first leg's USD through the exact ratio; its receipt names the first leg and its tier. */
function derivedLeg(event: WalletEvent, first: Leg, other: Leg, src: SourcedUsd, firstTier: FirstTier, extra: readonly number[]): LegPrice {
  const ratio = div(legAmount(first), legAmount(other));
  const implied: ImpliedReceipt = {
    pricedFirstLeg: first.n, pricedFirstMint: first.mint, pricedFirstTier: firstTier, otherLeg: other.n, otherMint: other.mint,
    ratio: toFraction(div(legAmount(other), legAmount(first))),
  };
  return pricedLeg({
    leg: other, unit: mul(ratio, src.usd), tier: "implied_fill", src, role: "derived", pricedFrom: first.n,
    ratio, extraReceiptIds: extra, notes: legNotes(event, other), receiptExtra: { implied },
  });
}

export function impliedFill(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  const pair = swapPair(event, legs);
  if (!pair) return [];
  for (const c of candidates(pair[0], pair[1], evidence)) {
    const src = tradeUsd(event, legs, c.leg.mint, evidence)
      ?? candleUsd(evidence.tokenCandles?.[c.leg.mint], event.blockTime, c.leg.mint, null);
    if (!src) continue;
    // The side priced first keeps the tier that priced it: this transaction's trade (own_fill) or its pool's candle.
    const tier: FirstTier = src.source === "candle" ? "candle" : "own_fill";
    const extra = [c.liquidity.receiptId];
    return [
      pricedLeg({ leg: c.leg, unit: src.usd, tier, src, role: "liquid", pricedFrom: c.leg.n, ratio: null,
        extraReceiptIds: extra, notes: legNotes(event, c.leg) }),
      derivedLeg(event, c.leg, c.other, src, tier, extra),
    ];
  }
  return [];
}

const isNoMarket = (p: LegPrice | undefined): boolean =>
  p?.assignment.tier === "inactive_source" && p.receipt?.label === NO_MARKET_LABEL;

function fraction(text: string): Rational | null {
  const m = /^(\d+)\/(\d+)$/.exec(text);
  return m && m[2] !== "0" ? rational(BigInt(m[1]!), BigInt(m[2]!)) : null;
}

/** A leg priced on its own from a positive price of its own mint, so its USD can lead the ratio; else null. */
function leadSource(leg: Leg, p: LegPrice | undefined): { src: SourcedUsd; tier: FirstTier; extra: number[] } | null {
  const r = p?.receipt;
  const tier = p?.assignment.tier;
  if (!p || !r || !tier || tier === "needs_review" || tier === "implied_fill" || tier === "inactive_source") return null;
  if (r.pricedFrom !== leg.n || r.sourceMint !== leg.mint || p.assignment.receiptId === null) return null;
  const usd = fraction(r.unitPriceExact);
  if (!usd || !isPositive(usd)) return null;
  const src: SourcedUsd = { mint: leg.mint, usd, usdText: r.sourceUsd, source: r.source, receiptId: p.assignment.receiptId, trade: r.trade, candle: r.candle };
  return { src, tier, extra: r.receiptIds.slice(1) };
}

/**
 * Owner decision 1 on #24 ("never $0 a priced swap"): the dead-token $0 (`inactive_source`, "no market") never
 * applies to a swap leg whose other side is priced. That leg is priced from what the user actually received or
 * paid: the priced side's value through the exact swap ratio (`implied_fill`, derived, its receipt pointing to the
 * priced side). The priced side keeps its own tier and becomes the side priced first (`liquid`). A side priced
 * only by `inactive_source` (a stale last price) never leads. Returns both replaced assignments, or none.
 */
export function impliedFromPricedSide(event: WalletEvent, legs: readonly Leg[], priced: ReadonlyMap<number, LegPrice>): LegPrice[] {
  const pair = swapPair(event, legs);
  if (!pair) return [];
  for (const [dead, first] of [pair, [pair[1], pair[0]]] as const) {
    if (!isNoMarket(priced.get(dead.n))) continue;
    const firstPrice = priced.get(first.n);
    const lead = leadSource(first, firstPrice);
    if (!lead || !firstPrice?.receipt) continue;
    return [
      { ...firstPrice, receipt: { ...firstPrice.receipt, role: "liquid" } },
      derivedLeg(event, first, dead, lead.src, lead.tier, lead.extra),
    ];
  }
  return [];
}
