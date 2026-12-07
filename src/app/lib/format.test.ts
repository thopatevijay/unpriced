// M3-06 AC4: Intl formatting helpers (docs/design/README.md §9). Locales and zones are pinned, so results don't
// depend on the machine running the tests.
import { describe, expect, it } from "vitest";
import {
  clockTime,
  compactAmount,
  dateTimeParts,
  exactAmount,
  formatCount,
  formatMoney,
  formatUnitPrice,
  receiptTime,
  unitPriceParts,
  viewerLocale,
} from "./format";

const U64_MAX = "18446744073709551615";
const ISO = "2026-12-05T10:34:22Z";

describe("token amounts from raw u64 + decimals", () => {
  it('"1" with 9 decimals is 0.000000001, exact and compact', () => {
    expect(exactAmount("1", 9, "en")).toBe("0.000000001");
    expect(compactAmount("1", 9, "en")).toBe("0.000000001");
  });

  it("u64 max formats without precision loss at any decimals", () => {
    expect(exactAmount(U64_MAX, 0, "en")).toBe("18,446,744,073,709,551,615");
    expect(exactAmount(U64_MAX, 9, "en")).toBe("18,446,744,073.709551615");
    expect(exactAmount(U64_MAX, 19, "en")).toBe("1.8446744073709551615");
    // Every digit survives: strip the grouping and the separator and the raw string comes back.
    expect(exactAmount(U64_MAX, 6, "en").replace(/[,.]/g, "")).toBe(U64_MAX);
  });

  it("groups per locale, with the locale's decimal separator", () => {
    expect(exactAmount("7818946429966", 6, "en")).toBe("7,818,946.429966");
    expect(exactAmount("7818946429966", 6, "en-IN")).toBe("78,18,946.429966");
    expect(exactAmount("7818946429966", 6, "de-DE")).toBe("7.818.946,429966");
  });

  it("compact list form never uses exponent notation", () => {
    expect(compactAmount("7818946429966", 6, "en")).toBe("7.819M");
    expect(compactAmount("5", 6, "en")).toBe("0.000005");
    expect(compactAmount("0", 6, "en")).toBe("0");
  });
});

describe("fiat", () => {
  it("INR uses lakh grouping in en-IN", () => {
    expect(formatMoney("123456.78", "inr", "en-IN")).toBe("₹1,23,456.78");
    expect(formatMoney("12345678.9", "inr", "en-IN")).toBe("₹1,23,45,678.90");
    expect(formatMoney("123456.78", "inr", "en")).toBe("₹123,456.78");
  });

  it("totals have two fraction digits; a tiny value keeps four significant digits", () => {
    expect(formatMoney("30.99", "usd", "en")).toBe("$30.99");
    expect(formatMoney("0.000123", "usd", "en")).toBe("$0.000123");
    expect(formatMoney("837.27", "brl", "pt-BR")).toBe("R$\u00a0837,27");
  });

  it("unit prices: four significant digits under 1, never exponent", () => {
    expect(formatUnitPrice("0.000003964", "usd", "en")).toBe("$0.000003964");
    expect(formatUnitPrice("152.5", "usd", "en")).toBe("$152.50");
  });

  it("very small unit prices are compact, with the full value alongside", () => {
    const p = unitPriceParts("0.00000000396412345678", "usd", "en");
    expect(p).toEqual({ text: "$0.0₈3964", full: "$0.00000000396412345678", compact: true });
    expect(unitPriceParts("0.000003964", "usd", "en")).toEqual({ text: "$0.000003964", full: "$0.000003964", compact: false });
    expect(unitPriceParts("0.0000000123", "inr", "en-IN").text).toBe("₹0.0₇123");
  });

  it("counts are grouped", () => {
    expect(formatCount(8622, "en")).toBe("8,622");
    expect(formatCount(123456, "en-IN")).toBe("1,23,456");
  });
});

describe("dates: local time with the zone name, and UTC", () => {
  it("lists show local + UTC", () => {
    expect(dateTimeParts(ISO, { locale: "en-IN", timeZone: "Asia/Kolkata" })).toEqual({ local: "5 Dec 2026, 16:04 IST", utc: "5 Dec 2026, 10:34 UTC" });
    expect(dateTimeParts(ISO, { locale: "en-GB", timeZone: "Europe/Berlin" })).toEqual({ local: "5 Dec 2026, 11:34 CET", utc: "5 Dec 2026, 10:34 UTC" });
  });

  it("receipts show local + UTC to the second", () => {
    expect(receiptTime(ISO, { locale: "en-IN", timeZone: "Asia/Kolkata" })).toBe("5 Dec 2026, 16:04:22 IST (10:34:22 UTC)");
    expect(receiptTime(ISO, { locale: "en-US", timeZone: "America/New_York" })).toBe("Dec 5, 2026, 05:34:22 EST (10:34:22 UTC)");
  });

  it("clock times: UTC plain, local with the zone name", () => {
    expect(clockTime(new Date(ISO), "UTC", "en-GB")).toBe("10:34");
  });
});

describe("viewerLocale", () => {
  it("is en without a browser", () => {
    // Node has a `navigator.language` of its own (the machine's locale); that is not a viewer.
    expect(viewerLocale()).toBe("en");
  });
});
