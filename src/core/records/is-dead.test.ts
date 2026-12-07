import { describe, expect, it } from "vitest";
import type { MarketTrade } from "../market/types";
import { isDead, knownTrades } from "./is-dead";

const NOW = new Date("2026-12-07T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const trade = (blockTime: Date, anomalous = false) => ({ blockTime, anomalous });
const MINT = "Dead1111111111111111111111111111111111111111";

function cgTrade(blockTime: Date, anomalous: boolean): MarketTrade {
  return {
    id: "t", txSignature: "sig", block: 1, blockTime, txFrom: "w", kind: "buy", fromToken: "So11111111111111111111111111111111111111112", toToken: MINT,
    fromAmount: "1", toAmount: "1", fromPriceUsd: "1", toPriceUsd: "1", volumeUsd: "5", anomalous, receiptId: 1,
  };
}

describe("isDead: no_trade_30d", () => {
  it("30 days since the last non-anomalous trade is dead", () => {
    expect(isDead({ trades: [trade(ago(30 * DAY))], totalReserveUsd: "5000" }, NOW)).toEqual({ rule: "no_trade_30d", lastTradeAt: ago(30 * DAY) });
  });

  it("29 days 23 hours is not dead", () => {
    expect(isDead({ trades: [trade(ago(30 * DAY - HOUR))], totalReserveUsd: "5000" }, NOW)).toBeNull();
  });

  it("a recent trade flagged anomalous is ignored: the older regular trade decides (dead)", () => {
    const facts = { trades: [trade(ago(1 * DAY), true), trade(ago(40 * DAY))], totalReserveUsd: "5000" };
    expect(isDead(facts, NOW)).toEqual({ rule: "no_trade_30d", lastTradeAt: ago(40 * DAY) });
  });

  it("CoinGecko's last trade time that is itself an anomalous trade does not keep the token alive", () => {
    const last = ago(2 * DAY);
    const trades = knownTrades(MINT, last, [cgTrade(last, true), cgTrade(ago(35 * DAY), false)]);
    expect(isDead({ trades, totalReserveUsd: "5000" }, NOW)?.rule).toBe("no_trade_30d");
  });

  it("CoinGecko's last trade time counts as a regular trade when no fetched trade says otherwise", () => {
    const trades = knownTrades(MINT, ago(2 * DAY), []);
    expect(isDead({ trades, totalReserveUsd: "5000" }, NOW)).toBeNull();
  });
});

describe("isDead: reserve_below_100", () => {
  const recent = [trade(ago(1 * DAY))];

  it("a reserve just below $100 is dead", () => {
    expect(isDead({ trades: recent, totalReserveUsd: "99.999999" }, NOW)).toEqual({ rule: "reserve_below_100", lastTradeAt: ago(DAY) });
  });

  it("exactly $100 is not dead", () => {
    expect(isDead({ trades: recent, totalReserveUsd: "100" }, NOW)).toBeNull();
    expect(isDead({ trades: recent, totalReserveUsd: "100.00" }, NOW)).toBeNull();
  });

  it("an unknown reserve never fires the rule", () => {
    expect(isDead({ trades: recent, totalReserveUsd: null }, NOW)).toBeNull();
  });

  it("with no known trade only the reserve rule can hold", () => {
    expect(isDead({ trades: [], totalReserveUsd: "0.0" }, NOW)?.rule).toBe("reserve_below_100");
    expect(isDead({ trades: [], totalReserveUsd: "1000" }, NOW)).toBeNull();
  });

  it("both rules hold: no_trade_30d is reported (checked first)", () => {
    expect(isDead({ trades: [trade(ago(90 * DAY))], totalReserveUsd: "0.23" }, NOW)?.rule).toBe("no_trade_30d");
  });
});
