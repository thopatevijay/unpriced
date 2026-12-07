// M2-04 AC4 (B6 #23): what each edge leg does to the swap price, one test per case, each on M2-01's real
// case fixture and the CoinGecko responses recorded for it. Only `trade` legs enter the ratio.
import { describe, expect, it } from "vitest";
import { normalise } from "@/core/ledger/normalise";
import type { Leg, LegRole, WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { div, fromRaw, mul, parseDecimal, toDecimal, toFraction } from "@/core/pricing/rational";
import { SOL_MINT } from "@/core/pricing/reference-assets";
import type { LegPrice, PricingEvidence } from "@/core/pricing/types";
import { loadCase } from "../../helpers/ledger-cases";
import { candles, poolTrades, walletTrades } from "../../helpers/pricing-evidence";

function event(name: string): WalletEvent {
  const c = loadCase(name);
  return normalise(c.tx, c.owner, c.ctx)[0]!;
}

const tokenLeg = (e: WalletEvent): Leg => e.legs.find((l) => l.role === "trade" && l.mint !== SOL_MINT)!;
const priceOf = (out: LegPrice[], n: number): LegPrice => out.find((p) => p.n === n)!;
const roles = (e: WalletEvent): LegRole[] => e.legs.map((l) => l.role);

/** The token's exact price with all legs, and with the given roles' legs removed. */
function withAndWithout(e: WalletEvent, evidence: PricingEvidence, drop: readonly LegRole[]): [LegPrice, LegPrice] {
  const token = tokenLeg(e);
  const all = priceOf(assignPrice(e, e.legs, evidence), token.n);
  const fewer = priceOf(assignPrice(e, e.legs.filter((l) => !drop.includes(l.role)), evidence), token.n);
  return [all, fewer];
}

describe("edge legs and the swap price (AC4)", () => {
  it("1 · fee leg: excluded from the ratio; the unit price is identical with and without it", () => {
    const e = event("sol-to-token-swap");
    expect(roles(e)).toContain("fee");
    const evidence = { trades: walletTrades("sol-to-token-swap") };
    const [all, fewer] = withAndWithout(e, evidence, ["fee"]);
    expect(all.assignment.tier).toBe("own_fill");
    expect(fewer.receipt!.unitPriceExact).toBe(all.receipt!.unitPriceExact);
    expect(fewer.assignment).toEqual(all.assignment);
    const fee = e.legs.find((l) => l.role === "fee")!;
    expect(priceOf(assignPrice(e, e.legs, evidence), fee.n).assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
  });

  it("2 · Jito tip and platform-fee legs: excluded from the ratio", () => {
    const jito = event("jito-tip-swap");
    expect(roles(jito)).toEqual(expect.arrayContaining(["tip", "platform_fee"]));
    const [a, b] = withAndWithout(jito, { trades: walletTrades("jito-tip-swap") }, ["tip", "platform_fee"]);
    expect(a.assignment.tier).toBe("own_fill");
    expect(b.receipt!.unitPriceExact).toBe(a.receipt!.unitPriceExact);
    // The SOL side of the ratio is the trade leg alone (29,629,628), not trade + platform fee (+370,371).
    expect(a.receipt!.ratio).toBe(toFraction(div(fromRaw("29629628", 9), fromRaw("143126687473", 6))));

    const pf = event("platform-fee-swap");
    const [c, d] = withAndWithout(pf, { trades: walletTrades("platform-fee-swap") }, ["platform_fee"]);
    expect(c.assignment.tier).toBe("own_fill");
    expect(d.receipt!.unitPriceExact).toBe(c.receipt!.unitPriceExact);
    expect(c.receipt!.ratio).toBe(toFraction(div(fromRaw("99540741", 9), fromRaw("612541345946", 6))));
  });

  it("3 · failed tx: no trade legs, no swap tier; only the fee leg goes on (to M2-05's tiers)", () => {
    const e = event("failed-tx");
    expect(e.kind).toBe("failed_tx");
    expect(roles(e)).toEqual(["fee"]);
    const out = assignPrice(e, e.legs, { referenceCandles: candles("wsol-open-close", "minute") });
    expect(out).toHaveLength(1);
    // M2-05: the fee leg is priced as SOL by the canonical SOL/USDC minute candle containing the block time.
    expect(out[0]!.assignment).toMatchObject({ tier: "candle" });
    expect(out[0]!.receipt!.candle).toMatchObject({ timeframe: "minute:1" });
    expect(assignPrice(e, e.legs)[0]!.assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
  });

  it("4 · non-signer fill: no fee leg; the ratio uses the trade legs only and equals CoinGecko's implied price", () => {
    // A real gasless swap (case `gasless-fill`): a relayer is account 0 and pays the network fee; the
    // wallet only co-signs, so it has no fee leg. CoinGecko lists the trade for the wallet.
    const GOOGLX = "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN";
    const e = event("gasless-fill");
    const c = loadCase("gasless-fill");
    const keys = c.tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
    expect(keys[0]).not.toBe(c.owner);
    expect(roles(e)).not.toContain("fee");
    const trades = walletTrades("gasless-fill");
    const cg = trades.find((t) => t.txSignature === e.signature)!;
    expect(cg.txFrom).toBe(c.owner);
    const token = e.legs.find((l) => l.mint === GOOGLX)!;
    const usdc = e.legs.find((l) => l.role === "trade" && l.mint !== GOOGLX)!;
    const p = priceOf(assignPrice(e, e.legs, { trades }), token.n);
    expect(p.assignment.tier).toBe("own_fill");
    // The ratio is the trade legs only: exactly the pool's amounts, which are CoinGecko's amounts.
    expect(p.receipt!.ratio).toBe(toFraction(div(fromRaw(usdc.rawAmount, usdc.decimals), fromRaw(token.rawAmount, token.decimals))));
    expect(fromRaw(token.rawAmount, token.decimals)).toEqual(parseDecimal(cg.fromAmount));
    expect(fromRaw(usdc.rawAmount, usdc.decimals)).toEqual(parseDecimal(cg.toAmount));
    // The price equals CoinGecko's implied price for that trade, exactly.
    const implied = mul(div(parseDecimal(cg.toAmount), parseDecimal(cg.fromAmount)), parseDecimal(cg.toPriceUsd));
    expect(p.receipt!.unitPriceExact).toBe(toFraction(implied));
    expect(toDecimal(parseDecimal(p.assignment.usdUnitPrice!), 6)).toBe(toDecimal(parseDecimal(cg.fromPriceUsd), 6));
    // The same trade from the pool's trade list (trades/range) gives the same price.
    const fromPool = priceOf(assignPrice(e, e.legs, { trades: poolTrades("gasless-fill") }), token.n);
    expect(fromPool.receipt!.unitPriceExact).toBe(p.receipt!.unitPriceExact);
  });

  it("4b · keeper fill (maker did not sign): no fee leg, a transfer_in, and no CoinGecko trade for the maker", () => {
    // The recorded keeper fill (Jupiter Trigger) has no fee leg. It is a `transfer_in` for the maker, and
    // CoinGecko's wallet trades for the maker hold no row for it (recorded: 0 rows), so no swap tier runs.
    const fill = event("nonsigner-fill");
    expect(fill.kind).toBe("transfer_in");
    expect(roles(fill)).not.toContain("fee");
    expect(walletTrades("nonsigner-fill")).toEqual([]);
    for (const p of assignPrice(fill, fill.legs, { trades: walletTrades("nonsigner-fill") })) {
      expect(p.assignment.tier).toBe("needs_review");
    }
    // A swap seen as a non-signer sees it (trade legs only, no fee leg) prices exactly at the ratio of
    // CoinGecko's own amounts × its SOL price for that trade.
    const e = event("jito-tip-swap");
    const trades = walletTrades("jito-tip-swap");
    const cg = trades.find((t) => t.txSignature === e.signature)!;
    const tradeOnly = e.legs.filter((l) => l.role === "trade");
    const p = priceOf(assignPrice(e, tradeOnly, { trades }), tokenLeg(e).n);
    const implied = mul(div(parseDecimal(cg.fromAmount), parseDecimal(cg.toAmount)), parseDecimal(cg.fromPriceUsd));
    expect(p.receipt!.unitPriceExact).toBe(toFraction(implied));
  });

  it("5 · Token-2022 transfer fee: the ratio uses the amount received; the receipt states the fee withheld", () => {
    const e = event("token2022-transfer-fee");
    const token = tokenLeg(e);
    expect(token.rawAmount).toBe("505445750036");
    const trades = walletTrades("token2022-transfer-fee");
    const p = priceOf(assignPrice(e, e.legs, { trades }), token.n);
    expect(p.assignment.tier).toBe("own_fill");
    expect(p.receipt!.ratio).toBe(toFraction(div(fromRaw("100000000", 9), fromRaw("505445750036", token.decimals))));
    expect(p.receipt!.notes).toEqual(["transfer fee withheld: 5105512627"]);
    // CoinGecko's hop reports what the pool sent (received + withheld), which is not what arrived.
    const hop = trades.find((t) => t.toToken === token.mint)!;
    expect(parseDecimal(hop.toAmount)).toEqual(fromRaw(String(505445750036n + 5105512627n), token.decimals));
  });

  it("6 · wSOL ATA opened and closed inside the swap: the folded rent never enters the reference amount", () => {
    const e = event("wsol-open-close");
    const sol = e.legs.find((l) => l.role === "trade" && l.mint === SOL_MINT)!;
    expect(sol.rawAmount).toBe("22161277");
    expect(roles(e)).not.toContain("rent");
    const token = tokenLeg(e);
    const p = priceOf(assignPrice(e, e.legs, { referenceCandles: candles("wsol-open-close", "minute") }), token.n);
    expect(p.assignment.tier).toBe("own_fill_candle_ref");
    expect(p.receipt!.ratio).toBe(toFraction(div(fromRaw("22161277", 9), fromRaw(token.rawAmount, token.decimals))));
  });

  it("7 · rent legs in a swap tx: excluded from the ratio", () => {
    const e = event("jito-tip-swap");
    const rent = e.legs.find((l) => l.role === "rent")!;
    expect(rent.rawAmount).toBe("2860040");
    const evidence = { trades: walletTrades("jito-tip-swap") };
    const [a, b] = withAndWithout(e, evidence, ["rent"]);
    expect(b.receipt!.unitPriceExact).toBe(a.receipt!.unitPriceExact);
    expect(priceOf(assignPrice(e, e.legs, evidence), rent.n).assignment).toMatchObject({ tier: "needs_review", reason: "no_market" });
  });

  it("8 · more than 2 net mints: needs_review with reason multi_asset", () => {
    const e = event("multi-asset-swap");
    expect(new Set(e.legs.filter((l) => l.role === "trade").map((l) => l.mint)).size).toBe(3);
    const out = assignPrice(e, e.legs, { referenceCandles: candles("wsol-open-close", "minute") });
    for (const leg of e.legs.filter((l) => l.role === "trade")) {
      expect(priceOf(out, leg.n).assignment).toEqual({ tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "multi_asset" });
    }
  });
});
