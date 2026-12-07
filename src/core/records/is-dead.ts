// `isDead` (M3-01): the dead rule for a token's record, over the facts the recording step gathered. It reuses the
// M2-05 rule (`deadRuleAt`) and CoinGecko's `is_anomalous` flag, the pricing module's existing outlier rule; there
// is no second rule. Pure: `now` is an input.
import type { MarketTrade } from "../market/types";
import { deadRuleAt, type DeadRuleResult, type DeadRuleTrade } from "./dead-rule";

export interface DeadFacts {
  /** Trades of the token known to the caller, each with its anomalous flag. */
  trades: readonly DeadRuleTrade[];
  /** Total reserve in USD across all pools now, decimal string; null when CoinGecko did not return it. */
  totalReserveUsd: string | null;
}

/** Which dead rule holds at `now` (`no_trade_30d` first, then `reserve_below_100`), or null when neither does. */
export function isDead(facts: DeadFacts, now: Date): DeadRuleResult | null {
  return deadRuleAt({ at: now, trades: facts.trades, totalReserveUsd: facts.totalReserveUsd });
}

const sameSecond = (a: Date, b: Date): boolean => Math.floor(a.getTime() / 1000) === Math.floor(b.getTime() / 1000);

/**
 * The trades the rule sees: the trades fetched around the last trade (with their flags), plus CoinGecko's
 * `last_trade_timestamp` as one non-anomalous trade, unless a fetched trade at that second is flagged anomalous
 * (then that timestamp was an anomalous trade and is not counted).
 */
export function knownTrades(mint: string, lastTradeAt: Date | null, fetched: readonly MarketTrade[]): DeadRuleTrade[] {
  const ofMint = fetched.filter((t) => t.fromToken === mint || t.toToken === mint);
  const trades: DeadRuleTrade[] = ofMint.map((t) => ({ blockTime: t.blockTime, anomalous: t.anomalous }));
  if (lastTradeAt) {
    const atThatSecond = ofMint.filter((t) => sameSecond(t.blockTime, lastTradeAt));
    const anomalousOnly = atThatSecond.length > 0 && atThatSecond.every((t) => t.anomalous);
    if (!anomalousOnly) trades.push({ blockTime: lastTradeAt, anomalous: false });
  }
  return trades;
}
