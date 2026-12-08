// M2-04 AC1 + AC2: own_fill and own_fill_candle_ref on real recorded swaps (M2-01 case fixtures) and the
// CoinGecko responses recorded for them (tests/fixtures/coingecko/pricing). Exact rationals throughout.
import { describe, expect, it } from "vitest";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { fromRaw, parseDecimal, rational, toDecimal, toFraction, div, mul } from "@/core/pricing/rational";
import { CANONICAL_SOL_USDC_POOL, SOL_MINT } from "@/core/pricing/reference-assets";
import { CANDLE_REF_BOUND } from "@/core/pricing/bounds";
import { loadCase } from "../../helpers/ledger-cases";
import { candles, receiptIdOf, walletTrades } from "../../helpers/pricing-evidence";

function event(name: string): WalletEvent {
  const c = loadCase(name);
  const [e] = normalise(c.tx, c.owner, c.ctx);
  if (!e) throw new Error(`no event for ${name}`);
  return e;
}

const sixSig = (text: string): string => toDecimal(parseDecimal(text), 6);
const exact = (fraction: string): ReturnType<typeof rational> => {
  const [n, d] = fraction.split("/");
  return rational(BigInt(n ?? "0"), BigInt(d ?? "1"));
};

const UTBL = "UTBLWADtnewbbhsnQN22biQ5WHFK7mzXWPTspPgpump";

describe("own_fill (AC1)", () => {
  const e = event("jito-tip-swap");
  const trades = walletTrades("jito-tip-swap");
  const cg = trades.find((t) => t.txSignature === e.signature)!;
  const out = assignPrice(e, e.legs, { trades });
  const token = out.find((p) => e.legs[p.n]?.mint === UTBL)!;
  const sol = out.find((p) => e.legs[p.n]?.mint === SOL_MINT && e.legs[p.n]?.role === "trade")!;

  it("prices the token at CoinGecko's price_to_in_usd for the same trade, to 6 significant figures", () => {
    expect(token.assignment.tier).toBe("own_fill");
    expect(cg.toToken).toBe(UTBL);
    expect(sixSig(token.assignment.usdUnitPrice!)).toBe(sixSig(cg.toPriceUsd));
    expect(sixSig(token.assignment.usdUnitPrice!)).toBe("0.0000128665");
  });

  it("the ratio is the on-chain raw trade amounts, exactly, as a rational", () => {
    const solLeg = e.legs[sol.n]!;
    const tokenLeg = e.legs[token.n]!;
    expect([solLeg.rawAmount, tokenLeg.rawAmount]).toEqual(["29629628", "143126687473"]);
    const ratio = div(fromRaw("29629628", 9), fromRaw("143126687473", 6));
    expect(token.receipt!.ratio).toBe(toFraction(ratio));
    expect(toFraction(ratio)).toBe(toFraction(rational(29629628n * 10n ** 6n, 143126687473n * 10n ** 9n)));
    expect(token.receipt!.unitPriceExact).toBe(toFraction(mul(ratio, parseDecimal(cg.fromPriceUsd))));
  });

  it("the reference leg carries CoinGecko's SOL price for the trade", () => {
    expect(sol.assignment.tier).toBe("own_fill");
    expect(sol.assignment.usdUnitPrice).toBe(toDecimal(parseDecimal(cg.fromPriceUsd), 30));
    expect(sol.receipt!.role).toBe("reference");
  });

  it("the receipt names the trade id, pool, dex, block and the response receipt", () => {
    const r = token.receipt!;
    expect(token.assignment.receiptId).toBe(receiptIdOf("wallet-trades-jito-tip-swap.json"));
    expect(r.receiptIds).toEqual([token.assignment.receiptId]);
    expect(r.trade).toEqual({ id: cg.id, txSignature: e.signature, pool: "8NPpd8cLeYeUu16TyPSmCqkgbY7YnkqamLCv8rtnYBBS", dex: "pump-fun", block: 478265617 });
    expect(r.sourceMint).toBe(SOL_MINT);
    expect(r.sourceUsd).toBe(cg.fromPriceUsd);
    expect(r.candle).toBeNull();
    expect(r.bound).toBeNull();
  });

  it("prices a token CoinGecko never priced, from the SOL hop of the same route (2024, two pools)", () => {
    const old = event("sol-to-token-swap");
    const hops = walletTrades("sol-to-token-swap");
    expect(hops.filter((t) => t.txSignature === old.signature).map((t) => `${t.fromToken}>${t.toToken}`))
      .toEqual([`${SOL_MINT}>EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`]);
    const priced = assignPrice(old, old.legs, { trades: hops });
    const token = priced.find((p) => old.legs[p.n]?.mint === "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4")!;
    expect(token.assignment.tier).toBe("own_fill");
    // 0.055 SOL for 2.955673 tokens (6 decimals) at CoinGecko's SOL price 129.7.
    expect(token.receipt!.unitPriceExact).toBe(toFraction(mul(div(fromRaw("55000000", 9), fromRaw("2955673", 6)), parseDecimal("129.7"))));
  });

  it("uses a trade_price_cache row by signature when no live trade is passed", () => {
    const priced = assignPrice(e, e.legs, {
      cachedTrades: [{ txSignature: e.signature, pool: cg.pool, block: cg.block, fromToken: cg.fromToken, toToken: cg.toToken, fromTokenUsd: cg.fromPriceUsd, toTokenUsd: cg.toPriceUsd, receiptId: cg.receiptId }],
    });
    const t = priced.find((p) => p.n === token.n)!;
    expect(t.assignment).toEqual(token.assignment);
    expect(t.receipt!.source).toBe("cached_trade");
  });

  it("a cached row matches legs by mint, as the live trade does: a routed hop's from-token the wallet never sold prices nothing (BL-01 7504151506)", () => {
    // Real case (price-scan-3v1tqulu, 6768KH1L…): the wallet sold SOL, CoinGecko's single hop is USDC → token.
    const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const routed = { ...cg, fromToken: usdc, fromPriceUsd: "1.0021086141235449724204866947601186290837803249900448434207411" };
    const live = assignPrice(e, e.legs, { trades: [routed] });
    const cached = assignPrice(e, e.legs, {
      cachedTrades: [{ txSignature: e.signature, pool: cg.pool, block: cg.block, fromToken: usdc, toToken: cg.toToken, fromTokenUsd: routed.fromPriceUsd, toTokenUsd: cg.toPriceUsd, receiptId: cg.receiptId }],
    });
    expect(cached.map((p) => p.assignment)).toEqual(live.map((p) => p.assignment));
    expect(cached.find((p) => p.n === sol.n)!.assignment.usdUnitPrice).not.toBe(toDecimal(parseDecimal(routed.fromPriceUsd), 30));
  });
});

describe("own_fill_candle_ref (AC2)", () => {
  it("same swap, trade match removed: SOL from the canonical SOL/USDC minute candle (no second candle at that second)", () => {
    const e = event("jito-tip-swap");
    const secondCandles = candles("jito-tip-swap", "second");
    const minuteCandles = candles("jito-tip-swap", "minute");
    expect(secondCandles.some((c) => c.ts.getTime() === e.blockTime.getTime())).toBe(false);
    const out = assignPrice(e, e.legs, { referenceCandles: [...secondCandles, ...minuteCandles] });
    const token = out.find((p) => e.legs[p.n]?.mint === UTBL)!;
    expect(token.assignment.tier).toBe("own_fill_candle_ref");
    const r = token.receipt!;
    expect(r.candle!.pool).toBe(CANONICAL_SOL_USDC_POOL);
    expect(r.candle!.timeframe).toBe("minute:1");
    expect(r.candle!.ts).toBe("2026-12-06T17:27:00.000Z");
    const candle = minuteCandles.find((c) => c.ts.toISOString() === r.candle!.ts)!;
    expect(r.candle!.close).toBe(candle.close);
    expect(token.assignment.receiptId).toBe(receiptIdOf("ohlcv-jito-tip-swap-minute.json"));
    expect(r.bound).toEqual({ relative: CANDLE_REF_BOUND.relative, status: CANDLE_REF_BOUND.status });
    expect(r.ratio).toBe(toFraction(div(fromRaw("29629628", 9), fromRaw("143126687473", 6))));
    expect(r.unitPriceExact).toBe(toFraction(mul(exact(r.ratio!), parseDecimal(candle.close))));
  });

  it("takes the second candle when one contains the block time", () => {
    const e = event("token2022-transfer-fee");
    const out = assignPrice(e, e.legs, { referenceCandles: candles("token2022-transfer-fee", "second") });
    const token = out.find((p) => e.legs[p.n]?.mint === "F9HbwimnK7QzwmS1Lj6stVuaBZxpBgQn1TjBqoL4iF3L")!;
    expect(token.assignment.tier).toBe("own_fill_candle_ref");
    expect(token.receipt!.candle).toMatchObject({ timeframe: "second:1", ts: "2026-12-01T23:45:41.000Z", close: "72.7270457073358" });
  });

  it("a trade match outranks the candle when both are passed", () => {
    const e = event("jito-tip-swap");
    const out = assignPrice(e, e.legs, {
      trades: walletTrades("jito-tip-swap"),
      referenceCandles: [...candles("jito-tip-swap", "second"), ...candles("jito-tip-swap", "minute")],
    });
    expect(out.find((p) => e.legs[p.n]?.mint === UTBL)!.assignment.tier).toBe("own_fill");
  });

  it("ignores candles of any other pool, and a candle that does not contain the block time", () => {
    const e = event("jito-tip-swap");
    const other = candles("tslax-usdc-token-to-token", "minute");
    const out = assignPrice(e, e.legs, { referenceCandles: [...other, ...candles("jito-tip-swap", "second")] });
    expect(out.find((p) => e.legs[p.n]?.mint === UTBL)!.assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
  });

  it("finds no SOL/USDC second candle for March 2024 in the canonical pool (recorded: empty)", () => {
    expect(candles("sol-to-token-swap", "second")).toEqual([]);
    expect(candles("token-to-sol-swap", "second")).toEqual([]);
  });
});
