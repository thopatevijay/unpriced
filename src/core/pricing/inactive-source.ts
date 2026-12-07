// inactive_source (M2-05): a leg of a token whose market had ended before the event. Used only for events
// strictly after the token's `last_trade_timestamp` (CoinGecko `tokenPrices` with include_inactive_source).
//   - The value is CoinGecko's last market price, labelled "last market price, N days before".
//   - A disposal (an outgoing leg) when the dead rule holds at the event time gets $0, labelled "no market";
//     the stale price stays in the receipt as evidence.
// Facts only: the labels say what the market data shows, never a tax outcome.
import type { Leg, WalletEvent } from "../ledger/types";
import { DAY_MS, deadRuleAt } from "../records/dead-rule";
import { pricedLeg } from "./own-fill";
import { isPositive, parseDecimal, rational, type Rational } from "./rational";
import { legFacts, type SourcedUsd } from "./sources";
import type { InactiveReceipt, LegPrice, PricingEvidence } from "./types";

export const NO_MARKET_LABEL = "no market";

/** Whole days from `from` to `to` (both in ms, to ≥ from), in integer arithmetic. */
export function wholeDays(fromMs: number, toMs: number): number {
  const diff = toMs - fromMs;
  return (diff - (diff % DAY_MS)) / DAY_MS;
}

export function lastMarketLabel(days: number): string {
  if (days < 1) return "last market price, less than 1 day before";
  return `last market price, ${days} ${days === 1 ? "day" : "days"} before`;
}

function positive(text: string | null): Rational | null {
  if (!text) return null;
  try {
    const v = parseDecimal(text);
    return isPositive(v) ? v : null;
  } catch {
    return null;
  }
}

/** One leg by inactive_source, or null (no last trade known, no price, or the event is not after the last trade). */
export function inactiveForLeg(event: WalletEvent, leg: Leg, evidence: PricingEvidence): LegPrice | null {
  const tp = evidence.tokenPrices?.[leg.mint];
  const last = tp?.lastTradeAt ?? null;
  const usd = positive(tp?.usd ?? null);
  if (!tp || !last || !usd || !tp.usd) return null;
  const at = event.blockTime;
  if (at.getTime() <= last.getTime()) return null;
  const days = wholeDays(last.getTime(), at.getTime());
  // CoinGecko's last trade time is the token's last non-anomalous trade known here; pool trades of the
  // token add to it (anomalous ones are ignored by the rule).
  const trades = [
    { blockTime: last, anomalous: false },
    ...(evidence.poolTrades ?? []).filter((t) => t.fromToken === leg.mint || t.toToken === leg.mint).map((t) => ({ blockTime: t.blockTime, anomalous: t.anomalous })),
  ];
  const dead = deadRuleAt({ at, trades, totalReserveUsd: tp.totalReserveUsd });
  const noMarket = dead !== null && leg.direction === "out";
  const inactive: InactiveReceipt = {
    lastTradeAt: last.toISOString(), daysBefore: days, staleUsd: tp.usd, totalReserveUsd: tp.totalReserveUsd, deadRule: dead?.rule ?? null,
  };
  const src: SourcedUsd = { mint: leg.mint, usd, usdText: tp.usd, source: "token_price", receiptId: tp.receiptId, trade: null, candle: null };
  return pricedLeg({
    leg, unit: usd, tier: "inactive_source", src, role: "token", pricedFrom: leg.n, ratio: null,
    notes: legFacts(event, leg),
    receiptExtra: { label: noMarket ? NO_MARKET_LABEL : lastMarketLabel(days), inactive },
    ...(noMarket ? { unitOverride: rational(0n) } : {}),
  });
}

export function inactiveSource(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  return legs.map((leg) => inactiveForLeg(event, leg, evidence)).filter((p): p is LegPrice => p !== null);
}
