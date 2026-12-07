// The dead-market rule (M2-05; M3-01 reuses it for the dead-token record). Pure: the time is an input,
// never the clock. A token is dead at `at` when either holds:
//   no_trade_30d       no non-anomalous trade in the 30 days up to `at` (its last one is ≥ 30 days old)
//   reserve_below_100  its total reserve across all pools is below $100
// Facts only: the rule says the market had ended, never what that means for tax.
import { parseDecimal } from "../decimal";
import type { DeadRule } from "./types";

export const DAY_MS = 86_400_000;
/** `no_trade_30d`: 30 days exactly is dead; 29 d 23 h is not. */
export const DEAD_NO_TRADE_MS = 30 * DAY_MS;
/** `reserve_below_100`: strictly below $100 (exactly $100 is not dead). */
export const DEAD_RESERVE_USD = 100n;

export interface DeadRuleTrade {
  blockTime: Date;
  /** CoinGecko's `is_anomalous`: such a trade is ignored. */
  anomalous: boolean;
}

export interface DeadRuleInput {
  at: Date;
  /** Trades of the token known to the caller (CoinGecko's last trade time counts as one non-anomalous trade). */
  trades: readonly DeadRuleTrade[];
  /** Total reserve in USD across all pools, as a decimal string, as known at `at`; null when unknown. */
  totalReserveUsd: string | null;
}

export interface DeadRuleResult {
  rule: DeadRule;
  /** The last non-anomalous trade at or before `at`, or null when none is known. */
  lastTradeAt: Date | null;
}

/** The last non-anomalous trade at or before `at`. */
export function lastTradeAt(at: Date, trades: readonly DeadRuleTrade[]): Date | null {
  let last: Date | null = null;
  for (const t of trades) {
    if (t.anomalous || t.blockTime.getTime() > at.getTime()) continue;
    if (!last || t.blockTime.getTime() > last.getTime()) last = t.blockTime;
  }
  return last;
}

function reserveBelow100(text: string | null): boolean {
  if (text === null) return false;
  try {
    const { digits, scale } = parseDecimal(text);
    return digits < DEAD_RESERVE_USD * 10n ** BigInt(scale);
  } catch {
    return false;
  }
}

/**
 * Which dead rule holds at `at`, or null. With no known trade before `at` the no-trade rule cannot be
 * shown, so only the reserve rule can hold.
 */
export function deadRuleAt(input: DeadRuleInput): DeadRuleResult | null {
  const last = lastTradeAt(input.at, input.trades);
  if (last && input.at.getTime() - last.getTime() >= DEAD_NO_TRADE_MS) return { rule: "no_trade_30d", lastTradeAt: last };
  if (reserveBelow100(input.totalReserveUsd)) return { rule: "reserve_below_100", lastTradeAt: last };
  return null;
}
