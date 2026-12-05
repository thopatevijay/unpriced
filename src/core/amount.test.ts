import { describe, expect, it } from "vitest";
import { formatRawAmount, parseRawAmount } from "./amount";

describe("raw amounts", () => {
  it("formats u64 amounts exactly, with no float rounding", () => {
    expect(formatRawAmount("18446744073709551615", 9)).toBe("18446744073.709551615");
    expect(formatRawAmount("1500000", 6)).toBe("1.5");
    expect(formatRawAmount("42", 9)).toBe("0.000000042");
    expect(formatRawAmount("0", 0)).toBe("0");
  });

  it("rejects values that are not raw u64 strings", () => {
    expect(() => parseRawAmount("1.5")).toThrow(RangeError);
    expect(() => parseRawAmount("-1")).toThrow(RangeError);
    expect(() => parseRawAmount("18446744073709551616")).toThrow(RangeError);
    expect(() => formatRawAmount("1", -1)).toThrow(RangeError);
  });
});
