// M3-06 AC2: the picker never lists a currency missing from the M2-03 list.
import { describe, expect, it } from "vitest";
import { FIAT_CURRENCIES } from "@/core/pricing/currencies";
import { currencyOptions, filterCurrencies, storedFiat } from "./currency-options";

const options = currencyOptions("en");
const listed = new Set<string>(FIAT_CURRENCIES);

describe("currency picker options", () => {
  it("lists exactly the M2-03 currencies, in its order, each with a name", () => {
    expect(options.map((o) => o.code)).toEqual([...FIAT_CURRENCIES]);
    expect(options.find((o) => o.code === "inr")?.name).toBe("Indian Rupee");
    expect(options.find((o) => o.code === "brl")?.name).toBe("Brazilian Real");
    for (const o of options) expect(o.name.length).toBeGreaterThan(0);
  });

  it("no query returns a currency outside the M2-03 list (every 0–3 letter query, plus names)", () => {
    const letters = "abcdefghijklmnopqrstuvwxyz".split("");
    const queries = ["", ...letters, ...letters.flatMap((a) => letters.map((b) => a + b))];
    queries.push(...queries.slice(27).flatMap((ab) => letters.map((c) => ab + c)), "dollar", "euro", "bitcoin", "cedi");
    for (const q of queries) for (const o of filterCurrencies(options, q)) expect(listed.has(o.code), q).toBe(true);
  });

  it("currencies CoinGecko has only current prices for are not offered (ghs, kzt, egp, xof)", () => {
    for (const code of ["ghs", "kzt", "egp", "xof", "btc", "eth"]) {
      expect(filterCurrencies(options, code).map((o) => o.code)).not.toContain(code);
      expect(storedFiat(code)).toBeNull();
    }
  });

  it("searches by code and by name, codes first, ignoring case and accents", () => {
    expect(filterCurrencies(options, "INR")[0]?.code).toBe("inr");
    expect(filterCurrencies(options, "rupee").map((o) => o.code)).toEqual(expect.arrayContaining(["inr", "pkr", "lkr"]));
    expect(filterCurrencies(options, "real").map((o) => o.code)).toContain("brl");
    expect(filterCurrencies(options, "BOLIVAR").map((o) => o.code)).toContain("vef");
    expect(filterCurrencies(options, "   ")).toHaveLength(FIAT_CURRENCIES.length);
  });

  it("reads a stored choice only if it is still supported", () => {
    expect(storedFiat("BRL")).toBe("brl");
    expect(storedFiat(null)).toBeNull();
  });
});
