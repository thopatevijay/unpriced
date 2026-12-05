import { describe, expect, it } from "vitest";
import {
  comparePositions,
  decideCoverage,
  formatPosition,
  inWindow,
  parsePosition,
  planWindow,
  PRE_2022_SLOT,
} from "@/core/ledger/coverage";

describe("history coverage (M1-03)", () => {
  it("complete, pre_2022_gap at the Dec-2022 slot boundary, and truncation wins", () => {
    expect(decideCoverage({ truncated: null, minSlot: PRE_2022_SLOT })).toEqual({ coverage: "complete", reason: null });
    expect(decideCoverage({ truncated: null, minSlot: PRE_2022_SLOT - 1 }).coverage).toBe("pre_2022_gap");
    expect(decideCoverage({ truncated: null, minSlot: null }).coverage).toBe("complete");
    expect(decideCoverage({ truncated: "tx_cap", minSlot: 1 })).toEqual({ coverage: "truncated", reason: "tx_cap" });
    expect(decideCoverage({ truncated: "rpc_error_range", minSlot: null }).reason).toBe("rpc_error_range");
  });

  it("plans the newest `cap` transactions as an inclusive window", () => {
    const newestFirst = [
      { slot: 30, transactionIndex: 2 },
      { slot: 30, transactionIndex: 1 },
      { slot: 20, transactionIndex: 9 },
      { slot: 20, transactionIndex: 4 },
      { slot: 10, transactionIndex: 0 },
    ];
    expect(planWindow(newestFirst, 10)).toEqual({
      total: 5,
      floor: { slot: 10, transactionIndex: 0 },
      ceiling: { slot: 30, transactionIndex: 2 },
      truncated: false,
    });
    const capped = planWindow(newestFirst, 3);
    expect(capped).toMatchObject({ total: 3, truncated: true, floor: { slot: 20, transactionIndex: 9 } });
    // Same slot as the floor but older in the block: outside the window.
    expect(inWindow({ slot: 20, transactionIndex: 4 }, capped.floor!, capped.ceiling!)).toBe(false);
    expect(inWindow({ slot: 20, transactionIndex: 9 }, capped.floor!, capped.ceiling!)).toBe(true);
    expect(inWindow({ slot: 31, transactionIndex: 0 }, capped.floor!, capped.ceiling!)).toBe(false);
    expect(planWindow([], 5)).toEqual({ total: 0, floor: null, ceiling: null, truncated: false });
    expect(() => planWindow([], 0)).toThrow(RangeError);
  });

  it("positions round-trip and order by slot then index", () => {
    expect(parsePosition(formatPosition({ slot: 477038862, transactionIndex: 151 }))).toEqual({ slot: 477038862, transactionIndex: 151 });
    expect(() => parsePosition("1:x")).toThrow(RangeError);
    expect(comparePositions({ slot: 1, transactionIndex: 9 }, { slot: 2, transactionIndex: 0 })).toBeLessThan(0);
  });
});
