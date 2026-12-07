// M3-10 (ADR 0015): SOL legs no earlier tier priced (no canonical SOL/USDC candle: every SOL leg before May 2026) are
// priced by stable_reference from CoinGecko's hourly SOL price. Recorded data: the ground-truth set's Helius pages and
// evidence (tests/eval), and the `/coins/solana/market_chart/range` responses recorded for it.
import { describe, expect, it } from "vitest";
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { coinChartRequest, ohlcvRequest, planRequests, type DoneRequest } from "@/core/pricing/plan-requests";
import { CANONICAL_SOL_USDC_POOL, SOL_MINT } from "@/core/pricing/reference-assets";
import { COIN_REFERENCE_IDS, SOL_CANDLE_FLOOR_MS, solCoinForLeg, STABLE_MAX_AGE_MS, stablePointAt } from "@/core/pricing/stable-reference";
import { TIER_CHAIN } from "@/core/pricing/tiers";
import type { PricingEvidence } from "@/core/pricing/types";
import { loadManifest, walletTransactions } from "../../eval/dataset";
import { evidenceFor, loadEvidence } from "../../eval/evidence";

const manifest = loadManifest();
const rec = loadEvidence(manifest);
const solPoints = rec.coinPrices.filter((p) => p.mint === SOL_MINT);
const withoutSol = (ev: PricingEvidence): PricingEvidence => ({ ...ev, coinPrices: (ev.coinPrices ?? []).filter((p) => p.mint !== SOL_MINT) });

interface Case { event: WalletEvent; evidence: PricingEvidence }
const cases: Case[] = manifest.wallets.flatMap((w) =>
  walletTransactions(w).flatMap((tx) => {
    try {
      return normalise(gtfaFullItemSchema.parse(tx), w.address)
        .filter((e) => e.kind !== "spam")
        .map((event) => ({ event, evidence: evidenceFor(rec, event.signature, tx.blockTime ?? 0) }));
    } catch {
      return [];
    }
  }),
);
const preMay = cases.filter((c) => c.event.blockTime.getTime() < SOL_CANDLE_FLOOR_MS);
const feeCase = preMay.find((c) => c.event.legs.some((l) => l.mint === SOL_MINT && l.role === "fee") && stablePointAt(solPoints, SOL_MINT, c.event.blockTime))!;
const feeLeg = feeCase.event.legs.find((l) => l.mint === SOL_MINT && l.role === "fee")!;
const priceOf = (c: Case, n: number, ev: PricingEvidence = c.evidence) => assignPrice(c.event, c.event.legs, ev).find((p) => p.n === n)!;

describe("SOL from CoinGecko's hourly coin price (ADR 0015)", () => {
  it("maps SOL to the `solana` coin, and runs SOL after `candle` and before `inactive_source`", () => {
    expect(COIN_REFERENCE_IDS[SOL_MINT]).toBe("solana");
    expect(solPoints.length).toBeGreaterThan(0);
    const names = TIER_CHAIN.map((t) => t.name);
    expect(names.lastIndexOf("stable_reference")).toBe(names.indexOf("candle") + 1);
    expect(names.lastIndexOf("stable_reference")).toBe(names.indexOf("inactive_source") - 1);
  });

  it("prices a pre-May-2026 SOL fee leg from the last hourly point at or before its block time (≤ 2 h), with its receipt", () => {
    const p = priceOf(feeCase, feeLeg.n);
    expect(p.assignment.tier).toBe("stable_reference");
    const r = p.receipt!;
    const t = feeCase.event.blockTime.getTime();
    const at = new Date(r.coinPrice!.pointAt).getTime();
    expect(at).toBeLessThanOrEqual(t);
    expect(t - at).toBeLessThanOrEqual(STABLE_MAX_AGE_MS);
    expect(solPoints.some((q) => q.ts.getTime() > at && q.ts.getTime() <= t)).toBe(false);
    const used = solPoints.find((q) => q.ts.getTime() === at)!;
    expect(r).toMatchObject({ tier: "stable_reference", source: "coin_price", sourceMint: SOL_MINT, sourceUsd: used.usd, receiptIds: [used.receiptId], role: "token", pricedFrom: feeLeg.n });
    expect(r.coinPrice).toEqual({ coinId: "solana", vsCurrency: "usd", interval: "hourly", pointAt: used.ts.toISOString() });
    expect(r.notes).toContain("network fee: not a trade");
    expect(p.assignment.usdUnitPrice).toBe(used.usd);
    // The receipt carries the request's receipt id and the point, never a key or the response body.
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/api[-_]?key|x-cg-pro|"prices"/i);
  });

  it("never uses a point after the block time, nor one more than 2 h older: the leg stays needs_review no_market", () => {
    const t = feeCase.event.blockTime.getTime();
    const later = solPoints.filter((q) => q.ts.getTime() > t);
    const stale = solPoints.filter((q) => t - q.ts.getTime() > STABLE_MAX_AGE_MS);
    expect(later.length).toBeGreaterThan(0);
    expect(stale.length).toBeGreaterThan(0);
    for (const pts of [later, stale]) {
      expect(solCoinForLeg(feeCase.event, feeLeg, { coinPrices: pts })).toBeNull();
      expect(priceOf(feeCase, feeLeg.n, { ...feeCase.evidence, coinPrices: pts }).assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
    }
  });

  it("an exactly priced tier still wins: SOL points change no leg that was priced without them, and only SOL legs move", () => {
    let moved = 0;
    for (const c of cases) {
      const before = assignPrice(c.event, c.event.legs, withoutSol(c.evidence));
      const after = assignPrice(c.event, c.event.legs, c.evidence);
      for (const b of before) {
        const a = after.find((x) => x.n === b.n)!;
        if (b.assignment.tier !== "needs_review") expect(a).toEqual(b);
        else if (a.assignment.tier !== "needs_review") {
          moved += 1;
          const leg = c.event.legs.find((l) => l.n === a.n)!;
          // A SOL leg priced by the coin price, or the other side of its swap derived from it (owner decision 1 on #24).
          expect(a.assignment.tier === "stable_reference" ? leg.mint : a.receipt?.implied?.pricedFirstTier).toBe(a.assignment.tier === "stable_reference" ? SOL_MINT : "stable_reference");
        }
      }
    }
    expect(moved).toBeGreaterThan(0);
    // An own fill with a SOL reference keeps own_fill even when a SOL point covers its time.
    const own = preMay.find((c) => priceOf(c, c.event.legs.find((l) => l.mint === SOL_MINT && l.role === "trade")?.n ?? -1)?.assignment.tier === "own_fill");
    expect(own).toBeDefined();
  });

  it("a post-May-2026 SOL leg keeps its canonical candle even with a coin point at its block time", () => {
    const c = cases.find((x) => x.event.blockTime.getTime() >= SOL_CANDLE_FLOOR_MS && x.event.legs.some((l) => l.mint === SOL_MINT && priceOf(x, l.n).assignment.tier === "candle"))!;
    const leg = c.event.legs.find((l) => l.mint === SOL_MINT && priceOf(c, l.n).assignment.tier === "candle")!;
    const point = { ...solPoints[0]!, ts: c.event.blockTime };
    const p = priceOf(c, leg.n, { ...c.evidence, coinPrices: [point] });
    expect(p.assignment.tier).toBe("candle");
    expect(p.receipt!.candle!.pool).toBe(CANONICAL_SOL_USDC_POOL);
  });

  it("plans the solana coin chart for a pre-May SOL leg and asks the canonical pool for no candle; after May, the ladder comes first", () => {
    const pre = { ...feeCase.event, kind: "fee" as const, legs: [feeLeg] };
    const plan = (e: WalletEvent, done: DoneRequest[] = []) => planRequests({ wallet: "w", events: [e], done, evidenceFor: () => ({}), poolsOf: () => undefined });
    const t = Math.floor(pre.blockTime.getTime() / 1000);
    expect(plan(pre).requests).toEqual([coinChartRequest(SOL_MINT, t)]);
    expect(coinChartRequest(SOL_MINT, t).coinId).toBe("solana");
    const post = { ...pre, blockTime: new Date(SOL_CANDLE_FLOOR_MS + 86_400_000) };
    const tp = Math.floor(post.blockTime.getTime() / 1000);
    const hour = ohlcvRequest(CANONICAL_SOL_USDC_POOL, "hour", tp);
    expect(plan(post).requests).toEqual([hour]);
    // The hour candle came back without one containing the block time: then the coin chart, once.
    expect(plan(post, [{ request: hour, ok: true }]).requests).toEqual([coinChartRequest(SOL_MINT, tp)]);
  });
});
