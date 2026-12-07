// M2-04 AC3: implied_fill on real token→token swaps (an xStock against a memecoin, Raydium CLMM) with the
// recorded CoinGecko trade, pools and candles. The liquid leg is priced; the other leg is derived from
// the exact ratio, so derived price × derived amount equals the liquid leg's value exactly.
import { describe, expect, it } from "vitest";
import { normalise } from "@/core/ledger/normalise";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { equals, fromRaw, mul, parseDecimal, rational, toDecimal, type Rational } from "@/core/pricing/rational";
import type { LegPrice, PricingEvidence } from "@/core/pricing/types";
import { loadCase } from "../../helpers/ledger-cases";
import { candles, receiptIdOf, recordedTransaction, topPoolLiquidity, walletTrades } from "../../helpers/pricing-evidence";

const TSLAX = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const IDLE = "BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT";
const liquidity = { [TSLAX]: topPoolLiquidity("tslax"), [IDLE]: topPoolLiquidity("bjcrmw") };

const exact = (fraction: string): Rational => {
  const [n, d] = fraction.split("/");
  return rational(BigInt(n ?? "0"), BigInt(d ?? "1"));
};
const value = (p: LegPrice, leg: Leg): Rational => mul(exact(p.receipt!.unitPriceExact), fromRaw(leg.rawAmount, leg.decimals));
const byMint = (e: WalletEvent, out: LegPrice[], mint: string): LegPrice => out.find((p) => e.legs[p.n]?.mint === mint)!;

function caseEvent(): WalletEvent {
  const c = loadCase("token-to-token-swap");
  return normalise(c.tx, c.owner, c.ctx)[0]!;
}

describe("implied_fill (AC3)", () => {
  it("the liquidity inputs rank TSLAx above IDLE by reserve_in_usd", () => {
    expect(parseDecimal(liquidity[TSLAX].reserveUsd).n * parseDecimal(liquidity[IDLE].reserveUsd).d)
      .toBeGreaterThan(parseDecimal(liquidity[IDLE].reserveUsd).n * parseDecimal(liquidity[TSLAX].reserveUsd).d);
  });

  it("prices the liquid leg from the transaction's CoinGecko trade and derives the other exactly", () => {
    const e = caseEvent();
    const trades = walletTrades("token-to-token-swap");
    const cg = trades.find((t) => t.txSignature === e.signature)!;
    const out = assignPrice(e, e.legs, { trades, liquidity });
    const liquid = byMint(e, out, TSLAX);
    const derived = byMint(e, out, IDLE);
    // M2-07 owner decision 2 (#24): the leg priced first keeps its own tier (this transaction's trade: own_fill).
    expect([liquid.assignment.tier, derived.assignment.tier]).toEqual(["own_fill", "implied_fill"]);
    expect(liquid.receipt!.implied ?? null).toBeNull();
    expect(derived.receipt!.implied).toMatchObject({ pricedFirstLeg: liquid.n, pricedFirstMint: TSLAX, pricedFirstTier: "own_fill", otherLeg: derived.n, otherMint: IDLE });
    expect(liquid.receipt!.role).toBe("liquid");
    expect(derived.receipt!.role).toBe("derived");
    expect(derived.receipt!.pricedFrom).toBe(liquid.n);
    expect(liquid.receipt!.sourceUsd).toBe(cg.fromPriceUsd);
    // The derived leg × its amount equals the liquid leg's value, exactly.
    expect(equals(value(derived, e.legs[derived.n]!), value(liquid, e.legs[liquid.n]!))).toBe(true);
    // And it agrees with CoinGecko's own price for the other side of the same trade.
    expect(cg.toToken).toBe(IDLE);
    expect(toDecimal(parseDecimal(derived.assignment.usdUnitPrice!), 6)).toBe(toDecimal(parseDecimal(cg.toPriceUsd), 6));
    // Both receipts link the trade response and the liquidity response.
    const ids = [cg.receiptId, receiptIdOf("token-pools-tslax.json")];
    expect(liquid.receipt!.receiptIds).toEqual(ids);
    expect(derived.receipt!.receiptIds).toEqual(ids);
  });

  it("without a trade match, prices the liquid leg from its pool's candle at the block time", () => {
    const { owner, tx } = recordedTransaction("5vAwqFaHLo4iCQRzdhk7Lay6m77vgLa5QhMptKjLo7QKFn6wJQcjmPgZ854NvZph6DcTEdrn5SxNn6r7Zd18MaNH");
    const e = normalise(tx, owner)[0]!;
    const minute = candles("tslax-usdc-token-to-token", "minute");
    const evidence: PricingEvidence = { liquidity, tokenCandles: { [TSLAX]: [...candles("tslax-usdc-token-to-token", "second"), ...minute] } };
    const out = assignPrice(e, e.legs, evidence);
    const liquid = byMint(e, out, TSLAX);
    const derived = byMint(e, out, IDLE);
    expect(liquid.assignment.tier).toBe("candle");
    expect(derived.assignment.tier).toBe("implied_fill");
    expect(derived.receipt!.implied?.pricedFirstTier).toBe("candle");
    expect(liquid.receipt!.candle).toMatchObject({ pool: "8aDaBQkTrS6HVMjyc6EZebgdiaXhLYGriDWKWWp1NpFF", timeframe: "minute:1", ts: "2026-12-05T12:26:00.000Z" });
    expect(liquid.assignment.receiptId).toBe(receiptIdOf("ohlcv-tslax-usdc-token-to-token-minute.json"));
    expect(equals(value(derived, e.legs[derived.n]!), value(liquid, e.legs[liquid.n]!))).toBe(true);
  });

  it("the case swap has no TSLAx candle containing its block time, so nothing is priced from a stale candle", () => {
    const e = caseEvent();
    const tokenCandles = { [TSLAX]: [...candles("tslax-usdc-token-to-token", "second"), ...candles("tslax-usdc-token-to-token", "minute")] };
    const out = assignPrice(e, e.legs, { liquidity, tokenCandles });
    for (const p of out) expect(p.assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
  });

  it("with no liquidity input there is no liquid leg to price", () => {
    const e = caseEvent();
    const out = assignPrice(e, e.legs, { trades: walletTrades("token-to-token-swap") });
    for (const p of out) expect(p.assignment.tier).toBe("needs_review");
  });
});
