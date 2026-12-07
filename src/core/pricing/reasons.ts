// needs_review reasons (M2-05). The union in types.ts is exhaustive: `reasonLabel` switches over it with a
// `never` default, so a reason added without a label fails typecheck. `unpricedReason` picks the reason for
// a leg no tier priced; `multi_asset` and `scaled_token` are decided by the engine before and after the chain.
import type { Leg, WalletEvent } from "../ledger/types";
import type { NeedsReviewReason, PricingEvidence } from "./types";

export function assertNever(value: never): never {
  throw new TypeError(`unhandled needs_review reason: ${String(value)}`);
}

/** Plain-language label for M2-07. Facts only. */
export function reasonLabel(reason: NeedsReviewReason): string {
  switch (reason) {
    case "multi_asset":
      return "more than two tokens changed hands, so there is no single price";
    case "scaled_token":
      return "the token's display multiplier at that time is not known";
    case "budget":
      return "the scan's market-data budget ran out before this was priced";
    case "no_market":
      return "no pool or candle covers this time";
    case "history_gap":
      return "this falls in a part of the wallet history that could not be read in full";
    case "spam_excluded":
      return "unsolicited spam token: kept, not priced";
    default:
      return assertNever(reason);
  }
}

/** True when the event's slot falls inside a range the ledger marks as incomplete. */
export function inHistoryGap(event: WalletEvent, evidence: PricingEvidence): boolean {
  return (evidence.historyGaps ?? []).some((g) => event.slot >= g.fromSlot && event.slot <= g.toSlot);
}

/**
 * Why a leg that no tier priced stays unpriced, strongest explanation first: a spam event is never priced,
 * a history gap explains a missing market, a spent budget means evidence was never fetched, and otherwise
 * no market covered the time.
 */
export function unpricedReason(event: WalletEvent, _leg: Leg, evidence: PricingEvidence): NeedsReviewReason {
  if (event.kind === "spam") return "spam_excluded";
  if (inHistoryGap(event, evidence)) return "history_gap";
  if (evidence.budgetExhausted === true) return "budget";
  return "no_market";
}
