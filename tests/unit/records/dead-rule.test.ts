// M2-05 AC5: the dead rule's boundaries. Pure function, shared with M3-01 (src/core/records/dead-rule.ts).
import { describe, expect, it } from "vitest";
import { DAY_MS, deadRuleAt, lastTradeAt } from "@/core/records/dead-rule";

const T0 = new Date("2024-04-22T05:52:30Z");
const after = (ms: number): Date => new Date(T0.getTime() + ms);
const HOUR = 3_600_000;

describe("dead rule (AC5)", () => {
  describe("30 days with no non-anomalous trade", () => {
    const trades = [{ blockTime: T0, anomalous: false }];
    it("29 d 23 h → not dead", () => {
      expect(deadRuleAt({ at: after(29 * DAY_MS + 23 * HOUR), trades, totalReserveUsd: "5000" })).toBeNull();
    });
    it("29 d 23 h 59 m 59.999 s → not dead", () => {
      expect(deadRuleAt({ at: after(30 * DAY_MS - 1), trades, totalReserveUsd: "5000" })).toBeNull();
    });
    it("30 d → dead (no_trade_30d)", () => {
      expect(deadRuleAt({ at: after(30 * DAY_MS), trades, totalReserveUsd: "5000" })).toEqual({ rule: "no_trade_30d", lastTradeAt: T0 });
    });
    it("trades after the event time do not count", () => {
      const later = [...trades, { blockTime: after(31 * DAY_MS), anomalous: false }];
      expect(deadRuleAt({ at: after(30 * DAY_MS), trades: later, totalReserveUsd: "5000" })?.rule).toBe("no_trade_30d");
    });
  });

  describe("total reserve below $100", () => {
    const trades = [{ blockTime: T0, anomalous: false }];
    const at = after(DAY_MS);
    it("$99.99 → dead (reserve_below_100)", () => {
      expect(deadRuleAt({ at, trades, totalReserveUsd: "99.99" })).toEqual({ rule: "reserve_below_100", lastTradeAt: T0 });
    });
    it("$100 and $100.00 → not dead", () => {
      expect(deadRuleAt({ at, trades, totalReserveUsd: "100" })).toBeNull();
      expect(deadRuleAt({ at, trades, totalReserveUsd: "100.00" })).toBeNull();
    });
    it("$99.999999999999999999 → dead", () => {
      expect(deadRuleAt({ at, trades, totalReserveUsd: "99.999999999999999999" })?.rule).toBe("reserve_below_100");
    });
    it("an unknown or unparseable reserve never makes a token dead", () => {
      expect(deadRuleAt({ at, trades, totalReserveUsd: null })).toBeNull();
      expect(deadRuleAt({ at, trades, totalReserveUsd: "1e1" })).toBeNull();
    });
  });

  describe("anomalous trades are ignored", () => {
    it("an anomalous trade 1 day before does not keep the market alive", () => {
      const trades = [{ blockTime: T0, anomalous: false }, { blockTime: after(29 * DAY_MS), anomalous: true }];
      expect(lastTradeAt(after(30 * DAY_MS), trades)).toEqual(T0);
      expect(deadRuleAt({ at: after(30 * DAY_MS), trades, totalReserveUsd: "5000" })?.rule).toBe("no_trade_30d");
    });
    it("a non-anomalous trade 1 day before does", () => {
      const trades = [{ blockTime: T0, anomalous: false }, { blockTime: after(29 * DAY_MS), anomalous: false }];
      expect(deadRuleAt({ at: after(30 * DAY_MS), trades, totalReserveUsd: "5000" })).toBeNull();
    });
    it("with only anomalous trades, the no-trade rule cannot be shown", () => {
      expect(deadRuleAt({ at: after(90 * DAY_MS), trades: [{ blockTime: T0, anomalous: true }], totalReserveUsd: "5000" })).toBeNull();
    });
  });
});
