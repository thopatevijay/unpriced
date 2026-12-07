import { describe, expect, it } from "vitest";
import type { PoolInfo, PoolTrade, SourcedCandle, TokenInfo, TokenPool, TokenPrice } from "../market/types";
import { buildDeadMarketRecord, lastTradedPool, notRequested, requestFailed, type RecordFacts } from "./build";
import { RECORD_FACTS } from "./types";

const MINT = "Dead1111111111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const AT = new Date("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
const LAST = new Date(AT.getTime() - 40 * DAY);

const token: TokenPrice = { mint: MINT, usd: "0.0001", totalReserveUsd: "2500.5", lastTradeAt: LAST, receiptId: 1 };
const pools: TokenPool[] = [
  { address: "Curve111111111111111111111111111111111111111", dex: "pump-fun", createdAt: new Date(0), reserveUsd: "2500.5", lastTradeAt: LAST, baseToken: MINT, quoteToken: SOL, receiptId: 2 },
  { address: "Amm11111111111111111111111111111111111111111", dex: "raydium", createdAt: new Date(0), reserveUsd: "0.1", lastTradeAt: new Date(LAST.getTime() - DAY), baseToken: MINT, quoteToken: SOL, receiptId: 2 },
];
const curve: PoolInfo = {
  address: pools[0]!.address, name: null, dex: "pump-fun", baseToken: MINT, quoteToken: SOL, createdAt: null, reserveUsd: "2500.5",
  baseTokenPriceUsd: null, quoteTokenPriceUsd: null, launchpad: { completed: false, completedAt: null, migratedTo: null }, receiptId: 3,
};
const candle = (day: string, volume: string): SourcedCandle => ({ pool: pools[0]!.address, timeframe: "day:1", ts: new Date(`${day}T00:00:00Z`), open: "1", high: "1", low: "1", close: "1", volume, receiptId: 4 });
const lastTrade: PoolTrade = {
  id: "t", txSignature: "sig", block: 1, blockTime: LAST, txFrom: "w", kind: "sell", fromToken: MINT, toToken: SOL,
  fromAmount: "10", toAmount: "0.001", fromPriceUsd: "0.0001", toPriceUsd: "150", volumeUsd: "0.15", anomalous: false, receiptId: 5, pool: pools[0]!.address,
};
const info: TokenInfo = {
  mint: MINT, name: "x", symbol: "X", decimals: 6, coingeckoCoinId: null, mintAuthority: "no", freezeAuthority: "no", isHoneypot: "false",
  holdersCount: 10, top10HolderPercent: "91.5", receiptId: 6,
};

function facts(over: Partial<RecordFacts> = {}): RecordFacts {
  return {
    at: AT,
    token: { ok: true, value: token },
    pools: { ok: true, value: pools },
    launchpads: new Map([[curve.address, { ok: true, value: curve }]]),
    candles: { ok: true, value: [candle("2026-10-29", "3.5"), candle("2026-10-27", "12")] },
    lastTrades: { ok: true, value: [lastTrade] },
    info: { ok: true, value: info },
    ...over,
  };
}

describe("buildDeadMarketRecord", () => {
  it("states every fact with its receipts when CoinGecko returned all of them", () => {
    const r = buildDeadMarketRecord(MINT, facts());
    expect(r).toMatchObject({
      mint: MINT,
      lastTradeAt: LAST,
      lastTradeUsd: "0.15",
      reserveUsdNow: "2500.5",
      deadRule: "no_trade_30d",
      topHolderShare: "91.5",
      securityFlags: { mintAuthority: "no", freezeAuthority: "no", isHoneypot: false },
      recordCoverage: [],
      receiptIds: [1, 2, 3, 4, 5, 6],
    });
    expect(r.liquiditySeries).toEqual([
      { day: "2026-10-27", reserveUsd: null, volumeUsd: "12" },
      { day: "2026-10-29", reserveUsd: null, volumeUsd: "3.5" },
    ]);
    expect(r.poolStatus).toEqual([
      expect.objectContaining({ pool: pools[0]!.address, status: "bonding_curve", graduated: false }),
      expect.objectContaining({ pool: pools[1]!.address, status: "inactive", graduated: null }),
    ]);
    expect(r.factReceipts).toEqual({
      dead_rule: [1, 5], last_trade_at: [1, 5], last_trade_usd: [5], liquidity_series: [4], reserve_usd_now: [1], pool_status: [2, 3], top_holder_share: [6], security_flags: [6],
      last_trade_price_usd: [5],
    });
    // M3-09: the mint was sold in its last trade, so its price is the trade's `from` side.
    expect([r.lastTradePriceUsd, r.lastTradePriceSource]).toEqual(["0.0001", "trade"]);
  });

  it('before 2026-05-01 the price is the day close of the candle requested for the mint ("day_close")', () => {
    const old = new Date("2024-04-22T05:52:30Z");
    const oldToken = { ...token, lastTradeAt: old };
    const mintCandle = { ...candle("2024-04-22", "9"), close: "0.0013", token: MINT, receiptId: 8 };
    const r = buildDeadMarketRecord(MINT, facts({ token: { ok: true, value: oldToken }, candles: { ok: true, value: [mintCandle] }, lastTrades: notRequested }));
    expect([r.lastTradePriceUsd, r.lastTradePriceSource, r.factReceipts.last_trade_price_usd]).toEqual(["0.0013", "day_close", [8]]);
    expect(r.recordCoverage).not.toContain("last_trade_price_usd");
  });

  it("names in record_coverage exactly the facts without a receipt", () => {
    const r = buildDeadMarketRecord(MINT, facts({ info: requestFailed, candles: { ok: true, value: [] }, lastTrades: notRequested }));
    expect(r.recordCoverage).toEqual(["last_trade_usd", "liquidity_series", "top_holder_share", "security_flags", "last_trade_price_usd"]);
    for (const f of RECORD_FACTS) expect(Boolean(r.factReceipts[f]?.length) !== r.recordCoverage.includes(f), f).toBe(true);
    expect([r.topHolderShare, r.securityFlags, r.lastTradeUsd, r.lastTradePriceUsd, r.lastTradePriceSource]).toEqual([null, null, null, null, null]);
  });

  it("without the token data the rule is not evaluated: dead_rule, last_trade_at and reserve are coverage", () => {
    const r = buildDeadMarketRecord(MINT, facts({ token: requestFailed }));
    expect(r.deadRule).toBeNull();
    expect(r.recordCoverage).toEqual(["last_trade_at", "last_trade_usd", "reserve_usd_now", "dead_rule", "last_trade_price_usd"]);
  });

  it("a mint CoinGecko returned nothing for states no rule outcome", () => {
    const r = buildDeadMarketRecord(MINT, facts({ token: { ok: true, value: { ...token, usd: null, totalReserveUsd: null, lastTradeAt: null } }, lastTrades: notRequested }));
    expect(r.deadRule).toBeNull();
    expect(r.recordCoverage).toEqual(expect.arrayContaining(["dead_rule", "last_trade_at", "reserve_usd_now"]));
  });

  it("an anomalous trade at CoinGecko's last trade time is not the last trade", () => {
    const anomalous = { ...lastTrade, blockTime: new Date(AT.getTime() - DAY), anomalous: true };
    const r = buildDeadMarketRecord(MINT, facts({ token: { ok: true, value: { ...token, lastTradeAt: anomalous.blockTime } }, lastTrades: { ok: true, value: [anomalous] } }));
    // No regular trade is known, so the 30-day rule cannot be shown; the reserve ($2,500.50) does not fire either.
    expect([r.deadRule, r.lastTradeAt]).toEqual([null, null]);
  });

  it("lastTradedPool picks the pool that traded last", () => {
    expect(lastTradedPool(pools)?.address).toBe(pools[0]!.address);
    expect(lastTradedPool([])).toBeNull();
  });
});
