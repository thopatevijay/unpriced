import { describe, expect, it } from "vitest";
import { buildReceipt, numberToDecimal, publicLinks, receiptParams } from "@/core/market/receipt";

const SHA = "ab".repeat(32);
const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

describe("buildReceipt", () => {
  it("keeps path, params, time, hash and the pool/dex/candle fields", () => {
    const at = new Date("2026-12-06T00:00:00Z");
    const r = buildReceipt({
      endpoint: `/onchain/networks/solana/pools/${POOL}/ohlcv/minute`,
      params: { limit: 5, aggregate: "1", before_timestamp: 1703301000 },
      fetchedAt: at,
      responseSha256: SHA,
      pool: POOL,
      dex: "raydium",
      candleTs: at,
      liquidityUsd: "123.4",
    });
    expect(Object.keys(r.params)).toEqual(["aggregate", "before_timestamp", "limit"]);
    expect(r).toMatchObject({ pool: POOL, dex: "raydium", candleTs: at, liquidityUsd: "123.4", block: null });
    expect(r.publicLinks).toEqual([{ label: "GeckoTerminal pool", url: `https://www.geckoterminal.com/solana/pools/${POOL}` }]);
  });

  it("drops every key-like parameter", () => {
    const params = receiptParams({ ["x_cg_pro" + "_api_key"]: "s3cret", "x-cg-demo-api-key": "s3cret", api_key: "s3cret", apikey: "s3cret", from: "1" });
    expect(params).toEqual({ from: "1" });
  });

  it("rejects a non-sha256 hash and a path carrying a query", () => {
    const base = { endpoint: "/key", params: {}, fetchedAt: new Date(), responseSha256: SHA };
    expect(() => buildReceipt({ ...base, responseSha256: "nope" })).toThrow(RangeError);
    expect(() => buildReceipt({ ...base, endpoint: "/key?x=1" })).toThrow(RangeError);
    expect(() => buildReceipt({ ...base, endpoint: "https://pro-api.coingecko.com/key" })).toThrow(RangeError);
  });

  it("links tokens and coins only when the ids are well-formed", () => {
    expect(publicLinks({ token: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", coinId: "dogwifcoin" }).map((l) => l.label)).toEqual([
      "GeckoTerminal token",
      "CoinGecko",
    ]);
    expect(publicLinks({ token: "javascript:alert(1)", coinId: "../../x" })).toEqual([]);
  });
});

describe("numberToDecimal", () => {
  it.each([
    [0.18141163508939412, "0.18141163508939412"],
    [1.2e-7, "0.00000012"],
    [1.3311008579422e-8, "0.000000013311008579422"],
    [2.5e21, "2500000000000000000000"],
    [-4e-7, "-0.0000004"],
    [42, "42"],
  ])("%s → %s", (n, s) => {
    expect(numberToDecimal(n)).toBe(s);
  });

  it("refuses NaN and Infinity", () => {
    expect(() => numberToDecimal(Number.NaN)).toThrow(RangeError);
    expect(() => numberToDecimal(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
