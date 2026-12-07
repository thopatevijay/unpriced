import { describe, expect, it } from "vitest";
import { SOL_MINT } from "../pricing/reference-assets";
import { koinlyCsv, koinlyDate, koinlyFileName, koinlyIndex, koinlyRows, type KoinlyLegInput } from "./koinly-custom-prices";

const MINT_A = "JAud8jM35Rg8jN6H7FhfbXxWe2jS4eoPoyvQkvQLpump";
const MINT_B = "Ak3Z4ikPJizzbpAdCbDCxtY653UBD2yE5qJPqArXpump";
const T0 = Date.UTC(2024, 0, 2, 3, 4, 5);
const LINK = "https://solscan.io/tx/5".padEnd(110, "x");

let seq = 0;
function leg(over: Partial<KoinlyLegInput> = {}): KoinlyLegInput {
  seq += 1;
  return {
    mint: MINT_A,
    symbol: null,
    signature: `sig${String(seq).padStart(4, "0")}`,
    ixIndex: 0,
    n: 0,
    blockTime: new Date(T0),
    rawAmount: "1000000",
    decimals: 6,
    tier: "own_fill",
    usdUnitPrice: "1.5",
    receiptLink: LINK,
    ...over,
  };
}

describe("koinlyDate", () => {
  it("is YYYY-MM-DD HH:mm:ss in UTC, zero-padded", () => {
    expect(koinlyDate(T0 / 1000)).toBe("2024-01-02 03:04:05");
    expect(koinlyDate(0)).toBe("1970-01-01 00:00:00");
  });
});

describe("koinlyRows", () => {
  it("same second, different rates: the later row shifts +1 s", () => {
    const rows = koinlyRows([leg({ usdUnitPrice: "2" }), leg({ usdUnitPrice: "3" })], MINT_A);
    expect(rows.map((r) => [r.date, r.rate])).toEqual([
      ["2024-01-02 03:04:05", "2"],
      ["2024-01-02 03:04:06", "3"],
    ]);
  });

  it("a shifted row that lands on the next existing second cascades, so no second appears twice", () => {
    const rows = koinlyRows(
      [leg({ usdUnitPrice: "1" }), leg({ usdUnitPrice: "2" }), leg({ usdUnitPrice: "4", blockTime: new Date(T0 + 1000) }), leg({ usdUnitPrice: "5", blockTime: new Date(T0 + 3000) })],
      MINT_A,
    );
    expect(rows.map((r) => [r.date, r.rate])).toEqual([
      ["2024-01-02 03:04:05", "1"],
      ["2024-01-02 03:04:06", "2"],
      ["2024-01-02 03:04:07", "4"],
      ["2024-01-02 03:04:08", "5"],
    ]);
    expect(new Set(rows.map((r) => r.date)).size).toBe(rows.length);
  });

  it("same second and same rate is one row", () => {
    expect(koinlyRows([leg({ usdUnitPrice: "1.50" }), leg({ usdUnitPrice: "1.5", n: 1 })], MINT_A)).toHaveLength(1);
  });

  it("orders by block time regardless of input order", () => {
    const rows = koinlyRows([leg({ usdUnitPrice: "9", blockTime: new Date(T0 + 60_000) }), leg({ usdUnitPrice: "1" })], MINT_A);
    expect(rows.map((r) => r.rate)).toEqual(["1", "9"]);
  });

  it("writes tiny rates as plain decimals, never exponent notation", () => {
    const csv = koinlyCsv([leg({ usdUnitPrice: "0.000000012" }), leg({ usdUnitPrice: "0.00000000000000000123000", blockTime: new Date(T0 + 1000) })], MINT_A);
    expect(csv).toContain(",0.000000012,");
    expect(csv).toContain(",0.00000000000000000123,");
    expect(csv).not.toMatch(/[0-9]e[-+]?[0-9]/);
  });

  it("excludes needs_review legs, other mints and reference mints", () => {
    const legs = [leg(), leg({ tier: "needs_review", usdUnitPrice: null, receiptLink: null, blockTime: new Date(T0 + 1000) }), leg({ mint: MINT_B }), leg({ mint: SOL_MINT })];
    expect(koinlyRows(legs, MINT_A)).toHaveLength(1);
    expect(koinlyRows(legs, SOL_MINT)).toHaveLength(0);
  });

  it("every row's Source carries the attribution, the tier and the receipt link", () => {
    const rows = koinlyRows([leg(), leg({ tier: "candle", usdUnitPrice: "2", blockTime: new Date(T0 + 5000) })], MINT_A);
    for (const r of rows) {
      expect(r.source).toContain("Data by CoinGecko API");
      expect(r.source).toContain(LINK);
    }
    expect(rows[1]!.source).toBe(`Data by CoinGecko API · candle · ${LINK}`);
  });
});

describe("koinlyCsv", () => {
  it("is the header plus one line per row, LF-terminated", () => {
    expect(koinlyCsv([leg()], MINT_A)).toBe(`Date,Rate,Source\n2024-01-02 03:04:05,1.5,Data by CoinGecko API · own_fill · ${LINK}\n`);
  });
});

describe("koinlyIndex", () => {
  it("orders tokens by USD value at stake, descending, and counts needs_review", () => {
    const legs = [
      leg({ mint: MINT_A, rawAmount: "2000000", usdUnitPrice: "1" }), // $2
      leg({ mint: MINT_B, rawAmount: "1000000", usdUnitPrice: "5" }), // $5
      leg({ mint: MINT_B, tier: "needs_review", usdUnitPrice: null, receiptLink: null }),
      leg({ mint: MINT_A, tier: "needs_review", usdUnitPrice: null, receiptLink: null }),
      leg({ mint: SOL_MINT, rawAmount: "999000000000", decimals: 9, usdUnitPrice: "100" }),
    ];
    const index = koinlyIndex(legs);
    expect(index.tokens.map((t) => [t.mint, t.valueUsd, t.rows, t.needsReview])).toEqual([
      [MINT_B, "5", 1, 1],
      [MINT_A, "2", 1, 1],
    ]);
    expect(index.excluded).toBe(2);
  });

  it("leaves out a token with no priced movement but still counts its needs_review", () => {
    const index = koinlyIndex([leg({ tier: "needs_review", usdUnitPrice: null, receiptLink: null })]);
    expect(index).toEqual({ tokens: [], excluded: 1 });
  });
});

describe("koinlyFileName", () => {
  it("is unpriced-<symbol>-<mint8>.csv with the symbol reduced to letters and digits", () => {
    expect(koinlyFileName(MINT_A, "BONK")).toBe("unpriced-BONK-JAud8jM3.csv");
    expect(koinlyFileName(MINT_A, "../=cmd|' /C calc'!A0")).toBe("unpriced-cmdCcalcA0-JAud8jM3.csv");
    expect(koinlyFileName(MINT_A, null)).toBe("unpriced-token-JAud8jM3.csv");
  });
});

describe("koinlyCsv cells go through the shared CSV writer", () => {
  it("quotes a Source cell holding quotes or commas, and keeps the rate a plain number", () => {
    const csv = koinlyCsv([leg({ receiptLink: 'https://x.example/a,"b"' })], MINT_A);
    expect(csv.split("\n")[1]).toBe('2024-01-02 03:04:05,1.5,"Data by CoinGecko API · own_fill · https://x.example/a,""b"""');
  });
});
