// M3-03 AC1: a fixture-built scan (the real pricing chain over recorded M0-03 transactions and M2-05 CoinGecko
// evidence) produces byte-exact Custom Prices files, one per token, plus the index (tests/fixtures/exports/koinly/).
import { describe, expect, it } from "vitest";
import { golden, goldenFiles, goldenLegs } from "../../../tests/helpers/koinly-golden";
import { koinlyCsv, koinlyFileName, koinlyIndex } from "./koinly-custom-prices";

const legs = goldenLegs();
const index = koinlyIndex(legs);

describe("Koinly Custom Prices golden files (pumpfun-trader)", () => {
  it("the scan has tokens to upload", () => {
    expect(index.tokens.length).toBeGreaterThan(0);
  });

  it("the index matches its golden file", () => {
    expect(golden("index.json", `${JSON.stringify(index, null, 2)}\n`)).toBe(`${JSON.stringify(index, null, 2)}\n`);
  });

  it("each token's CSV is byte-exact, unique per second, attributed and linked", () => {
    const names = index.tokens.map((t) => koinlyFileName(t.mint, t.symbol));
    for (const t of index.tokens) {
      const csv = koinlyCsv(legs, t.mint);
      const name = koinlyFileName(t.mint, t.symbol);
      expect(golden(name, csv), name).toBe(csv);
      const rows = csv.trimEnd().split("\n").slice(1);
      expect(rows).toHaveLength(t.rows);
      expect(new Set(rows.map((r) => r.split(",")[0])).size).toBe(rows.length);
      for (const r of rows) expect(r).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d+(\.\d+)?,Data by CoinGecko API · [a-z_]+ · https:\/\//);
    }
    expect(goldenFiles()).toEqual([...names].sort());
  });
});
