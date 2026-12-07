// AC 1 (pure half): one test per MarketData method parses a RECORDED real CoinGecko response with the
// adapter's zod schema and maps it into domain types. The full adapter path (SDK, transport, receipts,
// cache) replays the same fixtures in tests/integration/coingecko-adapter.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";

const read = (ref: string): unknown => JSON.parse(readFileSync(`tests/fixtures/coingecko/${ref}`, "utf8"));
const RID = 7;

// Endpoint families: wallet trades · pool trades/range · token pools · pool OHLCV · onchain simple price ·
// pool data · token info · coins market_chart/range · key. Nine methods over nine families.
describe("MarketData methods parse recorded responses into domain types", () => {
  it("walletTrades: multi-hop route gives one row per hop, same signature", () => {
    const body = s.walletTradesResponse.parse(read("wallet-trades/old-wallet-2023-12-22.json"));
    const trades = body.data.map((r) => m.toWalletTrade(r, RID));
    expect(trades.length).toBe(5);
    const hops = trades.filter((t) => t.txSignature.startsWith("3Ek9SCJRwW"));
    expect(hops.length).toBeGreaterThan(1);
    expect(new Set(hops.map((t) => t.block)).size).toBe(1);
    for (const t of trades) {
      expect(t.blockTime).toBeInstanceOf(Date);
      expect(t.fromPriceUsd).toMatch(/^\d+(\.\d+)?$/);
      expect(t.pool.length).toBeGreaterThan(30);
      expect(t.receiptId).toBe(RID);
    }
  });

  it("poolTradesRange: trades carry the pool; data starts 2026-05-01", () => {
    const body = s.poolTradesRangeResponse.parse(read("pool-trades-range/floor-2026-05-01.json"));
    const trades = body.data.map((r) => m.toPoolTrade(r, "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2", RID));
    expect(trades.length).toBe(5);
    expect(trades.every((t) => t.blockTime >= new Date("2026-05-01T00:00:00Z"))).toBe(true);
    expect(trades[0]?.pool).toBe("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2");
  });

  it("tokenPools: dex id and last trade time per pool (inactive source)", () => {
    const pools = m.toTokenPools(s.tokenPoolsResponse.parse(read("inactive-source/token-pools-inactive.json")), RID);
    const dead = pools.find((p) => p.address === "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK");
    expect(dead?.dex).toBe("raydium");
    expect(dead?.lastTradeAt?.toISOString()).toBe("2024-04-22T05:52:30.000Z");
    expect(dead).toMatchObject({ baseToken: "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1", quoteToken: "So11111111111111111111111111111111111111112" });
  });

  it("tokenPools without include_inactive_source parses; last trade time is null (BL-01 7462162183)", () => {
    // Recorded 2026-12-05 without the flag: CoinGecko omits `last_trade_timestamp` on every row.
    const pools = m.toTokenPools(s.tokenPoolsResponse.parse(read("token2022-scaled/token-pools-googlx.json")), RID);
    expect(pools.length).toBeGreaterThan(0);
    expect(pools.every((p) => p.lastTradeAt === null)).toBe(true);
  });

  it("pool: launchpad details of a graduated pump-fun bonding curve", () => {
    const bonding = m.toPoolInfo(s.poolResponse.parse(read("pricing2/pool-grad-bonding.json")), RID);
    expect(bonding.launchpad).toEqual({
      completed: true,
      completedAt: new Date("2026-06-04T16:26:13.000Z"),
      migratedTo: "GiV7bAkQ6dipyPd5rFuoQeLLBJCNrRwP57dETVe6ourc",
    });
    expect(m.toPoolInfo(s.poolResponse.parse(read("pricing2/pool-grad-pumpswap.json")), RID).launchpad).toBeNull();
  });

  it("poolOhlcv: candles as exact decimal strings, newest first", () => {
    const body = s.ohlcvResponse.parse(read("pool-ohlcv/wif-2023-12-23-second.json"));
    const candles = m.toCandles(body, "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx", "second:1", RID);
    expect(candles[0]?.ts.toISOString()).toBe("2023-12-23T03:09:59.000Z");
    expect(candles[0]?.open).toBe("0.18141163508939412");
    expect(candles[0]!.ts.getTime()).toBeGreaterThan(candles[1]!.ts.getTime());
  });

  it("tokenPrices: price, reserve and last trade time with include_inactive_source", () => {
    const mint = "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1";
    const [p] = m.toTokenPrices(s.simpleTokenPriceResponse.parse(read("inactive-source/simple-price-inactive.json")), [mint], RID);
    expect(p).toMatchObject({ mint, usd: "0.0000000133110085794228", receiptId: RID });
    expect(p?.lastTradeAt?.toISOString()).toBe("2024-04-22T05:52:30.000Z");
    expect(p?.totalReserveUsd).toMatch(/^0\.228/);
  });

  it("pool: dex, base/quote mints and reserve", () => {
    const pool = m.toPoolInfo(s.poolResponse.parse(read("pool-data/dead-pool.json")), RID);
    expect(pool).toMatchObject({
      address: "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK",
      dex: "raydium",
      baseToken: "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1",
      quoteToken: "So11111111111111111111111111111111111111112",
    });
    expect(pool.reserveUsd).toMatch(/^\d+(\.\d+)?$/);
  });

  it("tokenInfo: identity, authorities and holder concentration", () => {
    const wif = m.toTokenInfo(s.tokenInfoResponse.parse(read("token-info/wif.json")), RID);
    expect(wif).toMatchObject({ mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", decimals: 6, coingeckoCoinId: "dogwifcoin", mintAuthority: "no" });
    const thad = m.toTokenInfo(s.tokenInfoResponse.parse(read("token-info/dead-thad.json")), RID);
    expect(thad.coingeckoCoinId).toBeNull();
    expect(thad.top10HolderPercent).toBe("99.9449");
  });

  it("marketChartRange: hourly prices with millisecond timestamps", () => {
    const chart = m.toMarketChart(s.marketChartRangeResponse.parse(read("market-chart-range/solana-inr-hourly.json")), "solana", "inr", RID);
    expect(chart.prices.length).toBeGreaterThan(2);
    expect(chart.prices[0]?.ts.toISOString()).toBe("2026-09-10T00:00:00.000Z");
    expect(chart.prices[0]?.value).toMatch(/^\d+(\.\d+)?$/);
  });

  it("keyUsage: plan and monthly credits", () => {
    const usage = m.toKeyUsage(s.keyResponse.parse(read("key/key.json")));
    expect(usage).toMatchObject({ rateLimitPerMinute: 500, monthlyCredit: 500000 });
    expect(usage.usedThisMonth + usage.remainingThisMonth).toBe(500000);
  });
});

describe("schema mismatch", () => {
  it("a recorded body with a required field removed fails validation at that path", () => {
    const body = read("pool-ohlcv/wif-2023-12-23-second.json") as { data: { attributes: Record<string, unknown> } };
    delete body.data.attributes.ohlcv_list;
    const r = s.ohlcvResponse.safeParse(body);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["data", "attributes", "ohlcv_list"]);
  });
});
