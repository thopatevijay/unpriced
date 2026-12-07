import { describe, expect, it } from "vitest";
import type { PoolTrade, SourcedCandle } from "../market/types";
import type { FxRate } from "../pricing/fx";
import { POOL_TRADES_FLOOR_MS } from "../pricing/same-block";
import { lastTradePrice, lastTradeValue, plainDecimal, tradeSidePrice, valueAtLastTrade } from "./price";

const MINT = "Dead1111111111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const POOL = "Pool111111111111111111111111111111111111111";
const AFTER = new Date(POOL_TRADES_FLOOR_MS + 10 * 86_400_000 + 3_600_000);
const BEFORE = new Date("2024-04-22T05:52:30Z");

const trade = (over: Partial<PoolTrade> = {}): PoolTrade => ({
  id: "t", txSignature: "sig", block: 1, blockTime: AFTER, txFrom: "w", kind: "sell", fromToken: MINT, toToken: SOL,
  fromAmount: "10", toAmount: "0.001", fromPriceUsd: "0.0001234", toPriceUsd: "150.5", volumeUsd: "0.15", anomalous: false, receiptId: 7, pool: POOL,
  ...over,
});
const candle = (day: string, close: string, token: string | undefined = MINT, receiptId = 9): SourcedCandle => ({
  pool: POOL, timeframe: "day:1", ts: new Date(`${day}T00:00:00Z`), open: "1", high: "1", low: "1", close, volume: "5", receiptId,
  ...(token === undefined ? {} : { token }),
});

describe("lastTradePrice", () => {
  it('"trade": the price of the side whose token is the mint, when the mint was sold (from side)', () => {
    expect(lastTradePrice(MINT, AFTER, trade(), [])).toEqual({ usd: "0.0001234", source: "trade", receiptIds: [7] });
  });

  it('"trade": the price of the side whose token is the mint, when the mint was bought (to side)', () => {
    const buy = trade({ kind: "buy", fromToken: SOL, toToken: MINT, fromPriceUsd: "150.5", toPriceUsd: "0.0002" });
    expect(lastTradePrice(MINT, AFTER, buy, [])).toEqual({ usd: "0.0002", source: "trade", receiptIds: [7] });
  });

  it('"trade" never falls back to a candle on or after 2026-05-01: no trade price → no price (coverage)', () => {
    const day = AFTER.toISOString().slice(0, 10);
    expect(lastTradePrice(MINT, AFTER, null, [candle(day, "0.5")])).toBeNull();
    expect(lastTradePrice(MINT, AFTER, trade({ fromToken: "Other1111111111111111111111111111111111111", toToken: SOL }), [candle(day, "0.5")])).toBeNull();
  });

  it('"day_close" only before 2026-05-01: the close of the last-trade day, of the candle requested for the mint', () => {
    const candles = [candle("2024-04-21", "0.002"), candle("2024-04-22", "0.0013")];
    expect(lastTradePrice(MINT, BEFORE, null, candles)).toEqual({ usd: "0.0013", source: "day_close", receiptIds: [9] });
    // A trade price is never used before the floor (trades/range is not asked then): the candle wins.
    expect(lastTradePrice(MINT, BEFORE, trade({ blockTime: BEFORE }), candles)?.source).toBe("day_close");
  });

  it("a base-side (or other token's) candle never prices the mint, and another day's close is never carried", () => {
    expect(lastTradePrice(MINT, BEFORE, null, [candle("2024-04-22", "0.0013", "base")])).toBeNull();
    expect(lastTradePrice(MINT, BEFORE, null, [candle("2024-04-22", "0.0013", SOL)])).toBeNull();
    expect(lastTradePrice(MINT, BEFORE, null, [candle("2024-04-21", "0.0013")])).toBeNull();
  });

  it("no last trade → no price", () => {
    expect(lastTradePrice(MINT, null, trade(), [candle("2024-04-22", "1")])).toBeNull();
  });

  it("an exponent price from CoinGecko is stated in plain notation, exactly", () => {
    expect(lastTradePrice(MINT, AFTER, trade({ fromPriceUsd: "1.25e-7" }), [])?.usd).toBe("0.000000125");
    expect(tradeSidePrice(MINT, trade({ fromPriceUsd: "-1" }))).toBeNull();
    expect(plainDecimal("3E2")).toBe("300");
    expect(plainDecimal("0.10")).toBe("0.10");
  });
});

describe("valueAtLastTrade", () => {
  it("is exact on raw amounts with decimals 0, 6 and 9", () => {
    expect(valueAtLastTrade("3", 0, "0.1")).toBe("0.3");
    expect(valueAtLastTrade("1234567", 6, "0.0001234")).toBe("0.0001523455678");
    expect(valueAtLastTrade("123456789012345678", 9, "150.5")).toBe("18580246746.358024539");
    // u64 max at 9 decimals: no float drift.
    expect(valueAtLastTrade("18446744073709551615", 9, "0.000000001")).toBe("18.446744073709551615");
  });

  it("is null for an unknown or negative held amount, or no price", () => {
    expect(valueAtLastTrade(null, 6, "1")).toBeNull();
    expect(valueAtLastTrade(undefined, 6, "1")).toBeNull();
    expect(valueAtLastTrade("-5", 6, "1")).toBeNull();
    expect(valueAtLastTrade("5", 6, null)).toBeNull();
  });

  it("is zero when nothing was held", () => {
    expect(valueAtLastTrade("0", 6, "2")).toBe("0");
  });
});

describe("lastTradeValue", () => {
  const rate: FxRate = { hour: new Date("2024-04-22T05:00:00Z"), usdToFiat: "83.5" };

  it("applies the hourly rate at the last trade", () => {
    expect(lastTradeValue({ raw: "2000000", decimals: 6 }, "0.5", BEFORE, "inr", [rate])).toEqual({ usd: "1", fiat: "inr", value: "83.5", fx: "ok", rateHour: rate.hour });
  });

  it("no rate within 2 hours → fx_gap with no fiat value", () => {
    const late = new Date(rate.hour.getTime() + 2 * 3_600_000 + 1_000);
    expect(lastTradeValue({ raw: "2000000", decimals: 6 }, "0.5", late, "inr", [rate])).toMatchObject({ usd: "1", value: null, fx: "fx_gap" });
  });

  it("USD needs no rate; a negative held amount or no price gives no value", () => {
    expect(lastTradeValue({ raw: "1", decimals: 0 }, "0.5", BEFORE, "usd", [])).toMatchObject({ value: "0.5", fx: "ok" });
    expect(lastTradeValue({ raw: "-1", decimals: 0 }, "0.5", BEFORE, "usd", [])).toMatchObject({ usd: null, value: null, fx: null });
    expect(lastTradeValue({ raw: "1", decimals: 0 }, null, BEFORE, "usd", [])).toMatchObject({ usd: null, value: null, fx: null });
  });
});
