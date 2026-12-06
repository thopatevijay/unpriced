// M2-03: the pure FX core (ratio, lookup, conversion, chunk plan) and the currency list.
import { describe, expect, it } from "vitest";
import { FIAT_CURRENCIES, isSupportedFiat } from "@/core/pricing/currencies";
import {
  divDecimal,
  FX_CHUNK_MAX_MS,
  fxRatios,
  hoursBetween,
  lookupFx,
  mulDecimal,
  planFxChunks,
  toFiat,
  type FxRate,
} from "@/core/pricing/fx";

const H = 3_600_000;
const at = (iso: string) => new Date(iso);

describe("decimal arithmetic", () => {
  it("multiplies exactly, with no float", () => {
    expect(mulDecimal("0.1", "0.2")).toBe("0.02");
    expect(mulDecimal("123.456", "95.1234567")).toBe("11743.5614703552");
    expect(mulDecimal("1.50", "2")).toBe("3");
  });
  it("divides to 18 places, rounding half away from zero", () => {
    expect(divDecimal("1", "3")).toBe("0.333333333333333333");
    expect(divDecimal("2", "3")).toBe("0.666666666666666667");
    expect(divDecimal("9660.215523783378", "101.56828258356754", 4)).toBe("95.1106");
    expect(() => divDecimal("1", "0")).toThrow(RangeError);
  });
});

describe("toFiat: hourly lookup within 2 h", () => {
  const rates: FxRate[] = [
    { hour: at("2026-11-01T10:00:00Z"), usdToFiat: "88.5" },
    { hour: at("2026-11-01T11:00:00Z"), usdToFiat: "88.75" },
  ];

  it("uses the exact hour", () => {
    expect(toFiat("2", "inr", at("2026-11-01T11:00:00Z"), rates)).toEqual({ ok: true, fiat: "inr", value: "177.5", rateHour: at("2026-11-01T11:00:00Z") });
  });

  it("uses the hour at or before the timestamp, 59 minutes after it", () => {
    const v = toFiat("2", "inr", at("2026-11-01T10:59:00Z"), rates);
    expect(v).toEqual({ ok: true, fiat: "inr", value: "177", rateHour: at("2026-11-01T10:00:00Z") });
  });

  it("returns fx_gap past 2 h (never filled from a later or older rate)", () => {
    const v = toFiat("2", "inr", at("2026-11-01T13:00:01Z"), rates);
    expect(v).toEqual({ ok: false, code: "fx_gap", fiat: "inr", usd: "2" });
    expect(toFiat("2", "inr", at("2026-11-01T13:00:00Z"), rates).ok).toBe(true);
    expect(toFiat("2", "inr", at("2026-11-01T09:59:59Z"), rates).ok).toBe(false);
  });

  it("USD needs no rate", () => {
    expect(toFiat("1.25", "usd", at("2020-01-01T00:00:00Z"), [])).toEqual({ ok: true, fiat: "usd", value: "1.25", rateHour: null });
  });

  it("lookupFx picks the latest eligible hour", () => {
    expect(lookupFx(rates, at("2026-11-01T11:30:00Z"))?.usdToFiat).toBe("88.75");
  });
});

describe("fxRatios", () => {
  it("pairs points on the same timestamp and skips unpaired ones", () => {
    const usd = [
      { ts: at("2026-11-01T10:00:00Z"), value: "100" },
      { ts: at("2026-11-01T11:00:00Z"), value: "200" },
    ];
    const inr = [
      { ts: at("2026-11-01T10:00:00Z"), value: "8850" },
      { ts: at("2026-11-01T12:00:00Z"), value: "17800" },
    ];
    expect(fxRatios(usd, inr)).toEqual([{ hour: at("2026-11-01T10:00:00Z"), usdToFiat: "88.5" }]);
  });
});

describe("planFxChunks", () => {
  it("covers one year of hours in 4 windows of at most 100 days", () => {
    const hours = hoursBetween(at("2025-12-01T00:00:00Z"), at("2026-11-30T23:00:00Z"));
    const chunks = planFxChunks(hours);
    expect(chunks).toHaveLength(4);
    for (const c of chunks) expect(c.to.getTime() - c.from.getTime()).toBeLessThan(FX_CHUNK_MAX_MS);
    expect(chunks[0]!.from).toEqual(hours[0]);
    expect(chunks.at(-1)!.to).toEqual(hours.at(-1));
  });
  it("asks only for missing hours", () => {
    expect(planFxChunks([])).toEqual([]);
    const lone = at("2026-11-01T05:00:00Z");
    expect(planFxChunks([lone, new Date(lone.getTime() + 30 * 60_000)])).toEqual([{ from: lone, to: lone }]);
    const far = new Date(lone.getTime() + 200 * 24 * H);
    expect(planFxChunks([far, lone])).toEqual([{ from: lone, to: lone }, { from: far, to: far }]);
  });
});

describe("currency list (46 with history)", () => {
  it("holds the product's currencies and none of the current-only additions", () => {
    expect(FIAT_CURRENCIES).toHaveLength(46);
    for (const c of ["inr", "eur", "gbp", "brl", "ngn", "idr", "usd"]) expect(isSupportedFiat(c)).toBe(true);
    for (const c of ["ghs", "kzt", "egp", "xof"]) expect(isSupportedFiat(c)).toBe(false);
    expect(isSupportedFiat("INR")).toBe(false);
  });
});
