// M2-07 (ADR 0014): stable_reference prices USDC/USDT legs from CoinGecko's hourly coin price, on recorded data:
// the real wallet 7LS3xt… (tests/fixtures/helius/stable-only, 6 transactions moving only SOL and USDC) and the
// CoinGecko `/coins/usd-coin/market_chart/range` response its price scan recorded (price-scan-7ls3xt1t).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import { normalise } from "@/core/ledger/normalise";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { trimCoinPoints } from "@/core/pricing/market-results";
import { COIN_CHART_CELL_SECONDS, coinChartRequest, planRequests, tokenPoolsKey } from "@/core/pricing/plan-requests";
import { USDC_MINT, USDT_MINT } from "@/core/pricing/reference-assets";
import { STABLE_COIN_IDS, STABLE_MAX_AGE_MS, stableForLeg, stablePointAt } from "@/core/pricing/stable-reference";
import { TIER_CHAIN } from "@/core/pricing/tiers";
import type { CoinPricePoint } from "@/core/pricing/types";

const WALLET = "7LS3xt1TAEbtSUneiAVrqw1DLRc6n4ewixeQMrVhLt9U";
const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

const page = read("tests/fixtures/helius/stable-only/full-p1.json") as { response: { result: { data: unknown[] } } };
const events: WalletEvent[] = page.response.result.data.flatMap((tx) => normalise(gtfaFullItemSchema.parse(tx), WALLET));
const chart = m.toMarketChart(s.marketChartRangeResponse.parse(read("tests/fixtures/coingecko/price-scan-7ls3xt1t/coin-chart-001.json")), "usd-coin", "usd", 7);
const points: CoinPricePoint[] = chart.prices.map((p) => ({ mint: USDC_MINT, coinId: "usd-coin", ts: p.ts, usd: p.value, receiptId: 7 }));
const usdcLegs = events.flatMap((e) => e.legs.filter((l) => l.mint === USDC_MINT).map((leg) => ({ event: e, leg })));

describe("stable_reference (ADR 0014)", () => {
  it("the recorded wallet moves only SOL and USDC, and its USDC legs exist", () => {
    expect(events.length).toBeGreaterThan(0);
    expect(new Set(events.flatMap((e) => e.legs.map((l) => l.mint)))).toEqual(new Set(["So11111111111111111111111111111111111111112", USDC_MINT]));
    expect(usdcLegs.length).toBe(3);
  });

  it("sits after implied_fill and before same_block in the chain", () => {
    const names = TIER_CHAIN.map((t) => t.name);
    expect(names.indexOf("stable_reference")).toBe(names.indexOf("implied_fill") + 1);
    expect(names.indexOf("stable_reference")).toBe(names.indexOf("same_block") - 1);
  });

  it("prices every USDC leg from the last hourly point at or before the block time, with its receipt", () => {
    for (const { event, leg } of usdcLegs) {
      const priced = assignPrice(event, event.legs, { coinPrices: points }).find((p) => p.n === leg.n)!;
      expect(priced.assignment.tier).toBe("stable_reference");
      const r = priced.receipt!;
      const point = new Date(r.coinPrice!.pointAt).getTime();
      const t = event.blockTime.getTime();
      expect(point).toBeLessThanOrEqual(t);
      expect(t - point).toBeLessThanOrEqual(STABLE_MAX_AGE_MS);
      // No later point that is still at or before the block time was skipped.
      expect(points.some((p) => p.ts.getTime() > point && p.ts.getTime() <= t)).toBe(false);
      const used = points.find((p) => p.ts.getTime() === point)!;
      expect(r).toMatchObject({ source: "coin_price", sourceMint: USDC_MINT, sourceUsd: used.usd, receiptIds: [7], role: "token", pricedFrom: leg.n });
      expect(r.coinPrice).toEqual({ coinId: "usd-coin", vsCurrency: "usd", interval: "hourly", pointAt: used.ts.toISOString() });
      expect(priced.assignment.usdUnitPrice).not.toBe("1");
      expect(Number(priced.assignment.usdUnitPrice)).toBeGreaterThan(0.99);
      expect(Number(priced.assignment.usdUnitPrice)).toBeLessThan(1.01);
    }
  });

  it("never uses a point after the block time, nor one more than 2 h older; then the leg goes on down the chain", () => {
    const { event, leg } = usdcLegs[0]!;
    const t = event.blockTime.getTime();
    const later = points.filter((p) => p.ts.getTime() > t);
    expect(later.length).toBeGreaterThan(0);
    expect(stableForLeg(event, leg, { coinPrices: later })).toBeNull();
    const stale = points.filter((p) => t - p.ts.getTime() > STABLE_MAX_AGE_MS);
    expect(stablePointAt(stale, USDC_MINT, event.blockTime)).toBeNull();
    expect(assignPrice(event, event.legs, { coinPrices: later }).find((p) => p.n === leg.n)!.assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
  });

  it("prices only the reference stablecoins, by mint: never another token, never a USDT point for USDC", () => {
    const { event, leg } = usdcLegs[0]!;
    const other: Leg = { ...leg, mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" };
    expect(stableForLeg({ ...event, legs: [other] }, other, { coinPrices: points.map((p) => ({ ...p, mint: other.mint })) })).toBeNull();
    expect(stableForLeg(event, leg, { coinPrices: points.map((p) => ({ ...p, mint: USDT_MINT })) })).toBeNull();
    expect(STABLE_COIN_IDS).toEqual({ [USDC_MINT]: "usd-coin", [USDT_MINT]: "tether" });
  });

  it("plans the coin chart on a fixed 90-day grid and never asks for the stablecoin's pools", () => {
    const t = Math.floor(usdcLegs[0]!.event.blockTime.getTime() / 1000);
    const r = coinChartRequest(USDC_MINT, t);
    expect(r).toMatchObject({ kind: "coin_chart", coinId: "usd-coin", mint: USDC_MINT });
    expect(r.to - r.from).toBe(COIN_CHART_CELL_SECONDS + STABLE_MAX_AGE_MS / 1000);
    expect(r.from).toBeLessThanOrEqual(t - STABLE_MAX_AGE_MS / 1000);
    expect(r.to).toBeGreaterThan(t);
    expect(coinChartRequest(USDC_MINT, t + 1).key).toBe(r.key);
    const plan = planRequests({ wallet: WALLET, events, done: [], evidenceFor: () => ({}), poolsOf: () => undefined });
    expect(plan.requests.filter((q) => q.kind === "coin_chart").map((q) => q.key)).toEqual([r.key]);
    const keys = plan.requests.map((q) => q.key);
    expect(keys).not.toContain(tokenPoolsKey(USDC_MINT));
  });

  it("keeps only the points a scan event can use (at or before it, at most 2 h older)", () => {
    const times = usdcLegs.map(({ event }) => event.blockTime.getTime());
    const kept = trimCoinPoints(points, times);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(points.length);
    for (const p of kept) expect(times.some((t) => p.ts.getTime() <= t && t - p.ts.getTime() <= STABLE_MAX_AGE_MS)).toBe(true);
    for (const { event, leg } of usdcLegs) expect(stableForLeg(event, leg, { coinPrices: kept })?.assignment.tier).toBe("stable_reference");
  });
});
