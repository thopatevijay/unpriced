// M3-06: `t` is next-intl's translator over en.json; it keeps M2-07's contract (values, ICU plurals, grouped numbers,
// a loud error on a missing key).
import { describe, expect, it } from "vitest";
import { hasMessage, t } from "./messages";

describe("t", () => {
  it("substitutes values and groups numbers", () => {
    expect(t("fixList.loading.currency", { fiat: "INR" })).toBe("Updating values to INR…");
    expect(t("fixList.error.fxMissing", { fiat: "BRL", count: 8622 })).toBe("No BRL rate for 8,622 events; shown in USD.");
  });

  it("throws on a missing key", () => {
    expect(() => t("nope.not.here")).toThrow(/nope\.not\.here/);
  });

  it("hasMessage is true for a message and false for a namespace or a missing key", () => {
    expect(hasMessage("fx.label")).toBe(true);
    expect(hasMessage("fx")).toBe(false);
    expect(hasMessage("fx.nope")).toBe(false);
  });
});
