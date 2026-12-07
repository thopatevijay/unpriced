// M2-05 AC1: same_block on real transfers, from recorded CoinGecko pool trades (tests/fixtures/coingecko/pricing2).
//   - JAud8…pump transfer_out (wallet 3v1tQuLu, slot 477771234): the bonding-curve pool Ajn6… has 2 trades in
//     that very slot.
//   - HbQTL…pump transfer_out (wallet 21Nhije5, slot 467520898): no trade in that slot; the nearest trades in
//     the pool (same second, slots 467520900–467520902) price it.
import { describe, expect, it } from "vitest";
import type { PoolTrade } from "@/core/market/types";
import { assignPrice } from "@/core/pricing/engine";
import { add, div, fromRaw, mul, parseDecimal, rational, toFraction, type Rational } from "@/core/pricing/rational";
import { POOL_TRADES_FLOOR_MS, sameBlockForLeg } from "@/core/pricing/same-block";
import { poolTrades, recordedEvent, tokenPools } from "../../helpers/pricing2-evidence";

const JAUD8 = "JAud8jM35Rg8jN6H7FhfbXxWe2jS4eoPoyvQkvQLpump";
const HBQTL = "HbQTLcZ4iFVBzNfH6tNFk2tVAujwP1UfUZivVfoRpump";

/** Independent VWAP: Σ(usd × amount) / Σ amount over the token's side of each trade. */
function expectedVwap(trades: readonly PoolTrade[], mint: string): Rational {
  let value = rational(0n);
  let amount = rational(0n);
  for (const t of trades) {
    const [usd, qty] = t.fromToken === mint ? [t.fromPriceUsd, t.fromAmount] : [t.toPriceUsd, t.toAmount];
    value = add(value, mul(parseDecimal(usd), parseDecimal(qty)));
    amount = add(amount, parseDecimal(qty));
  }
  return div(value, amount);
}

describe("same_block (AC1)", () => {
  it("prices a real transfer from the pool's trades in the same slot", () => {
    const e = recordedEvent("5EqHTkk16y");
    expect(e.kind).toBe("transfer_out");
    const leg = e.legs.find((l) => l.mint === JAUD8)!;
    const trades = poolTrades("pricing2/pool-trades-jaud8-transfer.json");
    const sameSlot = trades.filter((t) => t.block === e.slot);
    expect(sameSlot).toHaveLength(2);

    const out = assignPrice(e, e.legs, { poolTrades: trades, pools: { [JAUD8]: tokenPools("pricing2/token-pools-jaud8.json") } });
    const p = out.find((x) => x.n === leg.n)!;
    expect(p.assignment.tier).toBe("same_block");
    const r = p.receipt!;
    expect(r.source).toBe("pool_trades");
    expect(r.sameBlock).toMatchObject({ pool: "Ajn6GjaCFQuBtr4T9weaPuXsWc2k51RGb2G5FW1xEmeE", slot: 477771234, match: "same_slot" });
    expect(r.sameBlock!.tradeIds.sort()).toEqual(sameSlot.map((t) => t.id).sort());
    expect(r.sameBlock!.window).toEqual({ from: "2026-12-05T12:06:37.000Z", to: "2026-12-05T12:08:37.000Z" });
    expect(r.unitPriceExact).toBe(toFraction(expectedVwap(sameSlot, JAUD8)));
    // Pool choice: the pumpswap and the second pump-fun pool were created after the transfer.
    expect(r.poolChoice!.chosen).toBe("Ajn6GjaCFQuBtr4T9weaPuXsWc2k51RGb2G5FW1xEmeE");
    expect(r.poolChoice!.rejected.map((x) => x.pool).sort()).toEqual(["9BADamXLUfQsCxf6JLb5RKB7PVuAgFbHrtqNjB4En5is", "AgEYVD6CbxDqvmSoF2DBQ21Cp8i1AK659w8cQ7eCFePg"]);
    expect(r.receiptIds[0]).toBe(p.assignment.receiptId);
    // Value of the leg = price × amount moved, exact.
    expect(mul(fromRaw(leg.rawAmount, leg.decimals), expectedVwap(sameSlot, JAUD8))).toEqual(mul(fromRaw(leg.rawAmount, leg.decimals), parseFraction(r.unitPriceExact)));
  });

  it("falls back to the nearest trades within ±60 s when the slot has none", () => {
    const e = recordedEvent("2GuwTxgida");
    const leg = e.legs.find((l) => l.mint === HBQTL)!;
    const trades = poolTrades("pricing2/pool-trades-hbqtl-transfer.json");
    expect(trades.some((t) => t.block === e.slot)).toBe(false);
    const nearest = trades.filter((t) => t.blockTime.getTime() === e.blockTime.getTime());
    expect(nearest.length).toBeGreaterThan(0);

    const p = assignPrice(e, e.legs, { poolTrades: trades, pools: { [HBQTL]: tokenPools("pricing2/token-pools-hbqtl.json") } }).find((x) => x.n === leg.n)!;
    expect(p.assignment.tier).toBe("same_block");
    expect(p.receipt!.sameBlock).toMatchObject({ pool: "4VgiqSUA4uACSzKQMWuGxMjm8Uq5RWrS4dmnsmC9dYo9", slot: 467520898, match: "nearest_60s" });
    expect(p.receipt!.sameBlock!.tradeIds.sort()).toEqual(nearest.map((t) => t.id).sort());
    expect(p.receipt!.unitPriceExact).toBe(toFraction(expectedVwap(nearest, HBQTL)));
  });

  it("takes only the nearest trades: trades 17 s away are not mixed with those in the same second", () => {
    // Ak3Z4…pump transfer at 02:06:45 (slot 467546306): the pool's trades are at 02:06:45 (slot 467546307) and 02:07:02.
    const e = recordedEvent("4CS1bG5TgJ");
    const leg = e.legs[0]!;
    const trades = poolTrades("pricing2/pool-trades-ak3z4-transfer.json");
    const p = sameBlockForLeg(e, leg, { poolTrades: trades })!;
    expect(p.receipt!.sameBlock!.match).toBe("nearest_60s");
    const used = trades.filter((t) => p.receipt!.sameBlock!.tradeIds.includes(t.id));
    expect(new Set(used.map((t) => t.blockTime.getTime())).size).toBe(1);
    expect(used.length).toBeLessThan(trades.length);
  });

  it("never runs before the trades/range floor (2026-05-01), where an empty page proves nothing (BL-01 7438364099)", () => {
    const e = recordedEvent("5EqHTkk16y");
    const trades = poolTrades("pricing2/pool-trades-jaud8-transfer.json");
    const before = { ...e, blockTime: new Date(POOL_TRADES_FLOOR_MS - 1000) };
    expect(sameBlockForLeg(before, e.legs.find((l) => l.mint === JAUD8)!, { poolTrades: trades })).toBeNull();
  });

  it("ignores anomalous trades", () => {
    const e = recordedEvent("5EqHTkk16y");
    const leg = e.legs.find((l) => l.mint === JAUD8)!;
    const trades = poolTrades("pricing2/pool-trades-jaud8-transfer.json").map((t) => (t.block === e.slot ? { ...t, anomalous: true } : t));
    const p = sameBlockForLeg(e, leg, { poolTrades: trades })!;
    expect(p.receipt!.sameBlock!.match).toBe("nearest_60s");
  });
});

function parseFraction(text: string): Rational {
  const [n, d] = text.split("/");
  return rational(BigInt(n!), BigInt(d!));
}
