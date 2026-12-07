// M2-05 edge legs (B6 #23), priced by the M2-05 tiers, one test per case, each on real recorded transactions
// (M2-01 cases and M0-03 wallet recordings) and real CoinGecko responses.
import { describe, expect, it } from "vitest";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { fromRaw, mul, rational, toDecimal } from "@/core/pricing/rational";
import { CANONICAL_SOL_USDC_POOL, SOL_MINT } from "@/core/pricing/reference-assets";
import type { LegPrice } from "@/core/pricing/types";
import { loadCase } from "../../helpers/ledger-cases";
import { candles as m204Candles, walletTrades } from "../../helpers/pricing-evidence";
import { candles, poolTrades, recordedEvent, tokenPools } from "../../helpers/pricing2-evidence";

function caseEvent(name: string): WalletEvent {
  const c = loadCase(name);
  return normalise(c.tx, c.owner, c.ctx)[0]!;
}

const byN = (out: LegPrice[], n: number): LegPrice => out.find((p) => p.n === n)!;

function expectSolCandle(p: LegPrice, timeframe: string): void {
  expect(p.assignment.tier).toBe("candle");
  expect(p.receipt!.sourceMint).toBe(SOL_MINT);
  expect(p.receipt!.candle).toMatchObject({ pool: CANONICAL_SOL_USDC_POOL, timeframe });
  expect(p.receipt!.poolChoice).toEqual({ chosen: CANONICAL_SOL_USDC_POOL, reason: "canonical SOL/USDC pool for SOL", rejected: [] });
}

describe("edge legs priced by M2-05 (B6 #23)", () => {
  it("1 · a failed tx's fee leg is priced as SOL by candle on the canonical SOL/USDC pool", () => {
    const e = caseEvent("failed-tx");
    expect(e.kind).toBe("failed_tx");
    const out = assignPrice(e, e.legs, { referenceCandles: [...m204Candles("wsol-open-close", "second"), ...m204Candles("wsol-open-close", "minute")] });
    const fee = e.legs.find((l) => l.role === "fee")!;
    const p = byN(out, fee.n);
    // The recorded second candles (60, up to 23:59:23) do not reach 23:59:41; the minute candle 23:59 does.
    expectSolCandle(p, "minute:1");
    expect(p.receipt!.notes).toContain("network fee: not a trade");
  });

  it("2 · fee and tip legs on a successful swap are priced as SOL the same way", () => {
    const e = caseEvent("jito-tip-swap");
    const out = assignPrice(e, e.legs, {
      trades: walletTrades("jito-tip-swap"),
      referenceCandles: [...m204Candles("jito-tip-swap", "second"), ...m204Candles("jito-tip-swap", "minute")],
    });
    const fee = e.legs.find((l) => l.role === "fee")!;
    const tip = e.legs.find((l) => l.role === "tip")!;
    expectSolCandle(byN(out, fee.n), byN(out, fee.n).receipt!.candle!.timeframe);
    expectSolCandle(byN(out, tip.n), byN(out, tip.n).receipt!.candle!.timeframe);
    expect(byN(out, fee.n).assignment.usdUnitPrice).toBe(byN(out, tip.n).assignment.usdUnitPrice);
    expect(byN(out, tip.n).receipt!.notes).toContain("tip: not a trade");
    // The swap's trade legs stay own_fill: the edge legs never enter its ratio.
    for (const l of e.legs.filter((x) => x.role === "trade")) expect(byN(out, l.n).assignment.tier).toBe("own_fill");
  });

  it("3 · rent_deposit and rent_refund legs are priced as SOL by candle, kind preserved, stated as not trades", () => {
    const evidence = { referenceCandles: [...candles("pricing2/ohlcv-rent-legs-second.json"), ...candles("pricing2/ohlcv-rent-legs-minute.json")] };
    for (const [sig, kind, word, tf] of [["ouaiaLrtqi", "rent_deposit", "deposit", "minute:1"], ["5oEE7h3UhR", "rent_refund", "refund", "second:1"]] as const) {
      const e = recordedEvent(sig);
      expect(e.kind).toBe(kind);
      const rent = e.legs.find((l) => l.role === "rent")!;
      const p = byN(assignPrice(e, e.legs, evidence), rent.n);
      expectSolCandle(p, tf);
      expect(p.receipt!.notes).toContain(`rent ${word}: not a trade`);
      expect(rent.direction).toBe(kind === "rent_deposit" ? "out" : "in");
    }
  });

  it("4 · a non-signer fill has no fee leg, so no fee assignment exists", () => {
    for (const name of ["gasless-fill", "nonsigner-fill"]) {
      const e = caseEvent(name);
      const out = assignPrice(e, e.legs, { referenceCandles: m204Candles("jito-tip-swap", "minute") });
      expect(e.legs.some((l) => l.role === "fee")).toBe(false);
      expect(out.map((p) => p.n)).toEqual(e.legs.map((l) => l.n));
      expect(out.filter((p) => e.legs.find((l) => l.n === p.n)!.role === "fee")).toEqual([]);
    }
  });

  it("5 · a Token-2022 transfer-fee receive is priced on the received amount, with the note in the receipt", () => {
    const e = caseEvent("token2022-transfer-fee");
    const MINT = "F9HbwimnK7QzwmS1Lj6stVuaBZxpBgQn1TjBqoL4iF3L";
    const leg = e.legs.find((l) => l.mint === MINT)!;
    expect(leg.direction).toBe("in");
    expect(leg.rawAmount).toBe("505445750036"); // received, after 5,105,512,627 withheld
    // No wallet trades in the evidence: own fill cannot run, so the receive is priced on its own by same_block.
    const trades = poolTrades("pricing2/pool-trades-t22fee.json");
    const p = byN(assignPrice(e, e.legs, { poolTrades: trades, pools: { [MINT]: tokenPools("pricing2/token-pools-t22fee.json") } }), leg.n);
    expect(p.assignment.tier).toBe("same_block");
    expect(p.receipt!.sameBlock).toMatchObject({ slot: e.slot, match: "same_slot", pool: "HgmUZ1fjntpxoqdcEiTDNkhtLTZrTK8GYKQQcbbknnRz" });
    expect(p.receipt!.notes).toEqual(["transfer fee withheld: 5105512627"]);
    // The value is unit price × the amount that arrived (not the pre-fee amount the pool sent).
    const [n, d] = p.receipt!.unitPriceExact.split("/");
    const unit = rational(BigInt(n!), BigInt(d!));
    const value = mul(unit, fromRaw(leg.rawAmount, leg.decimals));
    expect(value).not.toEqual(mul(unit, fromRaw(String(505445750036n + 5105512627n), leg.decimals)));
    expect(toDecimal(unit, 30)).toBe(p.assignment.usdUnitPrice);
  });

  it("6 · a folded wSOL open/close produces no priced leg: its net zero is skipped", () => {
    const e = caseEvent("wsol-open-close");
    // The wSOL account was opened and closed inside the swap: no rent leg and no zero-amount leg exist.
    expect(e.legs.some((l) => l.role === "rent")).toBe(false);
    expect(e.legs.every((l) => BigInt(l.rawAmount) > 0n)).toBe(true);
    const out = assignPrice(e, e.legs, { referenceCandles: [...m204Candles("wsol-open-close", "second"), ...m204Candles("wsol-open-close", "minute")] });
    expect(out).toHaveLength(e.legs.length);
    const sol = e.legs.filter((l) => l.mint === SOL_MINT);
    expect(sol.map((l) => l.role).sort()).toEqual(["fee", "trade"]);
  });

  it("7 · an airdrop_like receive is priced at receipt time by same_block or candle", () => {
    const e = recordedEvent("4m1FH6FJvz");
    expect(e.kind).toBe("airdrop_like");
    const leg = e.legs[0]!;
    const p = byN(assignPrice(e, e.legs, {
      pools: { [leg.mint]: tokenPools("pricing2/token-pools-xsc9qv.json") },
      poolCandles: candles("pricing2/ohlcv-xsc9qv-airdrop-second.json"),
    }), leg.n);
    expect(["same_block", "candle"]).toContain(p.assignment.tier);
    expect(p.receipt!.candle!.ts).toBe(e.blockTime.toISOString());
  });
});
