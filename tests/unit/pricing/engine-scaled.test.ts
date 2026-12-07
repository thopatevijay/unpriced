// BL-01 7462032947 (M2-09 → M2-04): the engine runs `scaledLegPricing` on every priced leg. Regression on
// M2-09's recorded ScaledUiAmount swaps (tests/fixtures/helius/scaled + the CoinGecko pool trades for the
// same signatures) and on M2-04's own token→token fixture (TSLAx is a ScaledUiAmount mint).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import { mulDecimal } from "@/core/decimal";
import { applyScaledMultipliers } from "@/core/ledger/scaled";
import { normalise } from "@/core/ledger/normalise";
import { assignPrice } from "@/core/pricing/engine";
import type { PricingEvidence, TradeEvidence } from "@/core/pricing/types";
import { loadCase } from "../../helpers/ledger-cases";
import { topPoolLiquidity, walletTrades } from "../../helpers/pricing-evidence";
import { eventOf, scaledMints, SNDKX, SWAPS, tx } from "../../helpers/scaled-fixtures";

const CG_DIR = "tests/fixtures/coingecko/token2022-scaled";
const POOLS: Record<string, string> = {
  "pool-trades-sndkx-1795160000.json": "8i7eHkYWCT6drxktZVSbJYHgbFjeYyz1q9mJRkvSokMQ",
  "pool-trades-googlx-1796433930.json": "GxgCVoHKS4yWz2DqYML2vgXDLVHCwGSy76MMjbKejnZk",
  "pool-trades-googlx-1796476200.json": "GxgCVoHKS4yWz2DqYML2vgXDLVHCwGSy76MMjbKejnZk",
};
const trades: TradeEvidence[] = Object.entries(POOLS).flatMap(([file, pool], i) =>
  s.poolTradesRangeResponse.parse(JSON.parse(readFileSync(join(CG_DIR, file), "utf8"))).data.map((row) => m.toPoolTrade(row, pool, 2000 + i)));
const evidence: PricingEvidence = { trades };

describe("scaled legs through the engine (BL-01 7462032947)", () => {
  it.each(SWAPS.map((sw) => [sw.file, sw] as const))("%s: priced on the unscaled amount, multiplier on the receipt, price unchanged", (_f, sw) => {
    const scaled = eventOf(sw.file, sw.owner);
    const plain = normalise(tx(sw.file), sw.owner)[0]!;
    const leg = scaled.legs.find((l) => l.mint === sw.mint && l.role === "trade")!;
    const withScaled = assignPrice(scaled, scaled.legs, evidence).find((p) => p.n === leg.n)!;
    const without = assignPrice(plain, plain.legs, evidence).find((p) => p.n === leg.n)!;
    // The multiplier never enters the price: identical to the same swap read without it.
    expect(withScaled.assignment).toEqual(without.assignment);
    if (sw.file === "tx-googlx-after.json") {
      // GOOGLx → USDC → SOL route: the recorded pool trade is the GOOGLx/USDC hop, which carries no SOL
      // price, and no candle is passed, so own fill has no reference and nothing is priced.
      expect(withScaled.assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
      return;
    }
    expect(withScaled.assignment.tier).toBe("own_fill");
    expect(without.receipt!.scaled).toBeNull();
    const line = withScaled.receipt!.scaled!;
    expect(line.multiplier).toBe(sw.multiplier);
    expect(line.basis).toBe("unscaled");
    expect(line.usdValue).toBe(mulDecimal(line.unscaledAmount, withScaled.assignment.usdUnitPrice!));
  });

  it("a scaled leg with no multiplier is needs_review scaled_token; the other leg keeps its price", () => {
    const sw = SWAPS[2];
    const ev = eventOf(sw.file, sw.owner, new Map([[SNDKX, null]]));
    const out = assignPrice(ev, ev.legs, evidence);
    const leg = ev.legs.find((l) => l.mint === SNDKX && l.role === "trade")!;
    expect(out.find((p) => p.n === leg.n)!.assignment).toEqual({ tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "scaled_token" });
    const other = ev.legs.find((l) => l.role === "trade" && l.mint !== SNDKX)!;
    expect(out.find((p) => p.n === other.n)!.assignment.tier).toBe("own_fill");
  });

  it("M2-04's token→token fixture: TSLAx unresolved → scaled_token; IDLE is still derived from the raw ratio", () => {
    const TSLAX = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
    const IDLE = "BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT";
    const c = loadCase("token-to-token-swap");
    const plain = normalise(c.tx, c.owner, c.ctx)[0]!;
    const ev = applyScaledMultipliers(plain, new Map([...scaledMints(), [TSLAX, null]]));
    const ev2 = { trades: walletTrades("token-to-token-swap"), liquidity: { [TSLAX]: topPoolLiquidity("tslax"), [IDLE]: topPoolLiquidity("bjcrmw") } };
    const out = assignPrice(ev, ev.legs, ev2);
    const base = assignPrice(plain, plain.legs, ev2);
    const tsla = ev.legs.find((l) => l.mint === TSLAX)!;
    const idle = ev.legs.find((l) => l.mint === IDLE)!;
    expect(out.find((p) => p.n === tsla.n)!.assignment).toMatchObject({ tier: "needs_review", reason: "scaled_token" });
    expect(out.find((p) => p.n === idle.n)).toEqual(base.find((p) => p.n === idle.n));
    // Read without the extension map (as M2-04's other tests do), every leg is not_scaled: no receipt change.
    for (const p of base) expect(p.receipt?.scaled ?? null).toBeNull();
  });
});
