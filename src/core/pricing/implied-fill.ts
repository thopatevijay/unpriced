// implied_fill (M2-04, ADR 0005): a swap of two tokens with no reference asset priced by own fill. The
// more liquid leg (higher `reserve_in_usd` among the liquidity passed in) is priced from this
// transaction's CoinGecko trade, else from its pool's candle at the block time; the other leg follows
// from the exact ratio, so derived price × derived amount equals the liquid leg's value exactly.
import type { Leg, WalletEvent } from "../ledger/types";
import { cmp, div, mul, parseDecimal } from "./rational";
import { candleUsd, legAmount, legNotes, tradeLegs, tradeUsd } from "./sources";
import { pricedLeg } from "./own-fill";
import type { LegPrice, LiquidityEvidence, PricingEvidence } from "./types";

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

export function impliedFill(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  if (event.kind !== "swap" || event.notes?.multi_asset === true) return [];
  const trades = tradeLegs(legs);
  if (trades.length !== 2) return [];
  const [a, b] = trades as [Leg, Leg];
  if (a.direction === b.direction || a.mint === b.mint) return [];
  for (const c of candidates(a, b, evidence)) {
    const src = tradeUsd(event, legs, c.leg.mint, evidence)
      ?? candleUsd(evidence.tokenCandles?.[c.leg.mint], event.blockTime, c.leg.mint, null);
    if (!src) continue;
    const ratio = div(legAmount(c.leg), legAmount(c.other));
    const extra = [c.liquidity.receiptId];
    return [
      pricedLeg({ leg: c.leg, unit: src.usd, tier: "implied_fill", src, role: "liquid", pricedFrom: c.leg.n, ratio: null,
        extraReceiptIds: extra, notes: legNotes(event, c.leg) }),
      pricedLeg({ leg: c.other, unit: mul(ratio, src.usd), tier: "implied_fill", src, role: "derived", pricedFrom: c.leg.n,
        ratio, extraReceiptIds: extra, notes: legNotes(event, c.other) }),
    ];
  }
  return [];
}
