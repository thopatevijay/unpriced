// M2-05 AC7: the needs_review reasons. The union is exhaustive: `reasonLabel` switches over it with a `never`
// default (typecheck fails when a reason is added without a case). Here: every reason has a label, and the
// reason for an unpriced leg follows the stated precedence on real events.
import { describe, expect, it } from "vitest";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { assertNever, reasonLabel, unpricedReason } from "@/core/pricing/reasons";
import { NEEDS_REVIEW_REASONS } from "@/core/pricing/types";
import { loadCase } from "../../helpers/ledger-cases";

function caseEvent(name: string): WalletEvent {
  const c = loadCase(name);
  return normalise(c.tx, c.owner, c.ctx)[0]!;
}

describe("needs_review reasons (AC7)", () => {
  it("the union is the ticket's list: multi_asset, scaled_token, budget, no_market, history_gap, spam_excluded (no fx_gap)", () => {
    expect([...NEEDS_REVIEW_REASONS].sort()).toEqual(["budget", "history_gap", "multi_asset", "no_market", "scaled_token", "spam_excluded"]);
  });

  it("every reason has a plain-language label", () => {
    const labels = NEEDS_REVIEW_REASONS.map(reasonLabel);
    expect(labels.every((l) => l.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("assertNever throws on a value outside the union", () => {
    expect(() => assertNever("fx_gap" as never)).toThrow(/unhandled needs_review reason: fx_gap/);
  });

  it("spam_excluded: a spam event is kept and never priced, whatever the evidence", () => {
    const e = caseEvent("spam-transfer");
    expect(e.kind).toBe("spam");
    for (const p of assignPrice(e, e.legs, { budgetExhausted: true })) {
      expect(p.assignment).toEqual({ tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "spam_excluded" });
    }
  });

  it("history_gap: an unpriced leg whose slot is in a range the ledger marks", () => {
    const e = caseEvent("airdrop"); // slot 109,998,614, before Dec 2022
    const gap = { historyGaps: [{ fromSlot: 0, toSlot: 111_491_818 }] };
    expect(assignPrice(e, e.legs, gap)[0]!.assignment.reason).toBe("history_gap");
    expect(assignPrice(e, e.legs, { historyGaps: [{ fromSlot: 0, toSlot: e.slot - 1 }] })[0]!.assignment.reason).toBe("no_market");
  });

  it("budget: the scan's budget ran out before the evidence was fetched", () => {
    const e = caseEvent("sol-transfer-out");
    for (const p of assignPrice(e, e.legs, { budgetExhausted: true })) expect(p.assignment.reason).toBe("budget");
  });

  it("no_market otherwise; precedence spam > history gap > budget > no_market", () => {
    const e = caseEvent("airdrop");
    expect(unpricedReason(e, e.legs[0]!, {})).toBe("no_market");
    expect(unpricedReason(e, e.legs[0]!, { budgetExhausted: true, historyGaps: [{ fromSlot: 0, toSlot: e.slot }] })).toBe("history_gap");
    expect(unpricedReason({ ...e, kind: "spam" }, e.legs[0]!, { budgetExhausted: true, historyGaps: [{ fromSlot: 0, toSlot: e.slot }] })).toBe("spam_excluded");
  });

  it("multi_asset still wins for the trade legs of a multi-asset swap", () => {
    const e = caseEvent("multi-asset-swap");
    const out = assignPrice(e, e.legs, { budgetExhausted: true });
    for (const l of e.legs.filter((x) => x.role === "trade")) expect(out.find((p) => p.n === l.n)!.assignment.reason).toBe("multi_asset");
  });
});
