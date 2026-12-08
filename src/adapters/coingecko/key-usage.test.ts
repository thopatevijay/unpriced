import { describe, expect, it } from "vitest";
import { alertDedupeKey, creditRatio, thresholdsReached, utcMonth } from "./key-usage";
import { isCoingeckoHost } from "./key-usage-env";

describe("credit thresholds (M4-05)", () => {
  it("ratio is used / monthly credit of the account; 0 without a credit", () => {
    expect(creditRatio({ usedThisMonth: 250_000, monthlyCredit: 500_000 })).toBe(0.5);
    expect(creditRatio({ usedThisMonth: 5, monthlyCredit: 0 })).toBe(0);
  });

  it("49% reaches nothing, 50% reaches 50, 81% reaches 50 and 80", () => {
    expect(thresholdsReached(0.49)).toEqual([]);
    expect(thresholdsReached(0.5)).toEqual([50]);
    expect(thresholdsReached(0.81)).toEqual([50, 80]);
    expect(thresholdsReached(1.2)).toEqual([50, 80]);
  });

  it("alerts are deduped per UTC month and threshold", () => {
    expect(utcMonth(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12");
    expect(alertDedupeKey("2026-12", 80)).toBe("coingecko:credit-alert:2026-12:80");
  });

  it("reads the plan only from CoinGecko's own host (never a replay server or local fake)", () => {
    expect(isCoingeckoHost(null)).toBe(true);
    expect(isCoingeckoHost("https://pro-api.coingecko.com/api/v3")).toBe(true);
    expect(isCoingeckoHost("http://127.0.0.1:4010")).toBe(false);
    expect(isCoingeckoHost("not a url")).toBe(false);
  });
});
