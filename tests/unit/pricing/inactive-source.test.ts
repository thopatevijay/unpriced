// M2-05 AC4: inactive_source on the dead token THAD (mint H8Cp2v…), from the recorded onchain simple price with
// include_inactive_source (M0-04): last trade 2024-04-22T05:52:30Z, price 0.0000000133110085794228, total reserve
// $0.228…. The events are probes at chosen times around that last trade (one THAD leg each).
import { describe, expect, it } from "vitest";
import type { Leg, LegDirection, WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { inactiveForLeg, lastMarketLabel, NO_MARKET_LABEL } from "@/core/pricing/inactive-source";
import type { PricingEvidence } from "@/core/pricing/types";
import { candles, tokenPools, tokenPrice } from "../../helpers/pricing2-evidence";

const THAD = "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1";
const LAST = new Date("2024-04-22T05:52:30Z");
const DAY = 86_400_000;

function probe(at: Date, direction: LegDirection): { event: WalletEvent; leg: Leg } {
  const leg: Leg = { n: 0, mint: THAD, rawAmount: "1000000", decimals: 6, direction, uiMultiplier: null, role: "trade" };
  const kind = direction === "in" ? "transfer_in" : "transfer_out";
  return { leg, event: { signature: `probe-${at.toISOString()}`, ixIndex: 0, slot: 0, blockTime: at, kind, notes: null, legs: [leg] } };
}

const evidence = (): PricingEvidence => ({
  tokenPrices: { [THAD]: tokenPrice("inactive-source/simple-price-inactive.json", THAD) },
});

describe("inactive_source (AC4)", () => {
  it("the recorded data: last trade time, price and a reserve under $100", () => {
    const tp = tokenPrice("inactive-source/simple-price-inactive.json", THAD);
    expect(tp.lastTradeAt).toEqual(LAST);
    expect(tp.usd).toBe("0.0000000133110085794228");
    expect(tp.totalReserveUsd).toMatch(/^0\.228/);
  });

  it("an event before (or at) last_trade_timestamp never gets it", () => {
    for (const at of [new Date(LAST.getTime() - 22 * 60_000), LAST]) {
      for (const dir of ["in", "out"] as const) {
        const { event, leg } = probe(at, dir);
        expect(inactiveForLeg(event, leg, evidence())).toBeNull();
        const [p] = assignPrice(event, event.legs, evidence());
        expect(p!.assignment.tier).not.toBe("inactive_source");
      }
    }
    // With the pool's candles, the event 22 minutes before the last trade is priced by its hour candle instead.
    const { event } = probe(new Date(LAST.getTime() - 22 * 60_000), "out");
    const withCandles: PricingEvidence = {
      ...evidence(),
      pools: { [THAD]: tokenPools("inactive-source/token-pools-inactive.json") },
      poolCandles: candles("pricing2/ohlcv-thad-dead-hour.json"),
    };
    expect(assignPrice(event, event.legs, withCandles)[0]!.assignment.tier).toBe("candle");
  });

  it("a receipt 12 days after gets the last market price, labelled \"last market price, 12 days before\"", () => {
    const { event, leg } = probe(new Date(LAST.getTime() + 12 * DAY + 3 * 3_600_000), "in");
    const [p] = assignPrice(event, event.legs, evidence());
    expect(p!.assignment).toMatchObject({ tier: "inactive_source", usdUnitPrice: "0.0000000133110085794228" });
    expect(p!.receipt!.label).toBe("last market price, 12 days before");
    expect(p!.receipt!.source).toBe("token_price");
    expect(p!.receipt!.inactive).toMatchObject({ lastTradeAt: LAST.toISOString(), daysBefore: 12, staleUsd: "0.0000000133110085794228" });
    expect(inactiveForLeg(event, leg, evidence())!.assignment).toEqual(p!.assignment);
  });

  it("a disposal after the dead rule holds gets $0 \"no market\"; the stale price stays in the receipt", () => {
    // Reserve $0.23 < $100: dead by `reserve_below_100` 12 days after; 31 days after, `no_trade_30d` holds too.
    for (const [days, rule] of [[12, "reserve_below_100"], [31, "no_trade_30d"]] as const) {
      const { event } = probe(new Date(LAST.getTime() + days * DAY), "out");
      const [p] = assignPrice(event, event.legs, evidence());
      expect(p!.assignment).toMatchObject({ tier: "inactive_source", usdUnitPrice: "0" });
      expect(p!.receipt!.label).toBe(NO_MARKET_LABEL);
      expect(p!.receipt!.unitPriceExact).toBe("0/1");
      expect(p!.receipt!.sourceUsd).toBe("0.0000000133110085794228");
      expect(p!.receipt!.inactive).toMatchObject({ staleUsd: "0.0000000133110085794228", deadRule: rule, daysBefore: days });
      expect(p!.receipt!.receiptIds[0]).toBe(p!.assignment.receiptId);
    }
  });

  it("a disposal after the last trade while the market is not dead keeps the last market price", () => {
    // The same recorded price with a reserve of $100 exactly (not below $100), 12 days after: not dead.
    const tp = { ...tokenPrice("inactive-source/simple-price-inactive.json", THAD), totalReserveUsd: "100" };
    const { event } = probe(new Date(LAST.getTime() + 12 * DAY), "out");
    const [p] = assignPrice(event, event.legs, { tokenPrices: { [THAD]: tp } });
    expect(p!.assignment.usdUnitPrice).toBe("0.0000000133110085794228");
    expect(p!.receipt!.label).toBe("last market price, 12 days before");
    expect(p!.receipt!.inactive!.deadRule).toBeNull();
  });

  it("labels: under a day and a single day", () => {
    expect(lastMarketLabel(0)).toBe("last market price, less than 1 day before");
    expect(lastMarketLabel(1)).toBe("last market price, 1 day before");
    expect(lastMarketLabel(12)).toBe("last market price, 12 days before");
  });
});
