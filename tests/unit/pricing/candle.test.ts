// M2-05 AC2: the candle tier on recorded CoinGecko pool OHLCV.
//   second: the Xsc9qv airdrop of wallet 21Nhije5 (2026-11-08 23:32:23), pool 49iMat… has a second candle at that second.
//   minute and hour: the dead THAD/SOL pool HGQfgR…, whose recorded second candles (M0-04, 1,000 requested) hold
//   only 05:52:30 and whose minute candles hold only 05:52 on 2024-04-22. The probe times below are chosen inside
//   that recorded data; the candles are the real responses.
import { describe, expect, it } from "vitest";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import { CANDLE_TIER_LADDER, candleForLeg } from "@/core/pricing/candle";
import { assignPrice } from "@/core/pricing/engine";
import type { PricingEvidence } from "@/core/pricing/types";
import { candles, recordedEvent, tokenPools } from "../../helpers/pricing2-evidence";

const XSC9QV = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const THAD = "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1";
const THAD_POOL = "HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK";

/** A THAD receipt at `iso`: a probe event (one incoming leg) to ask the tier for the candle at that time. */
function thadProbe(iso: string): { event: WalletEvent; leg: Leg } {
  const leg: Leg = { n: 0, mint: THAD, rawAmount: "1000000", decimals: 6, direction: "in", uiMultiplier: null, role: "trade" };
  return { leg, event: { signature: `probe-${iso}`, ixIndex: 0, slot: 0, blockTime: new Date(iso), kind: "transfer_in", notes: null, legs: [leg] } };
}

const thadEvidence = (): PricingEvidence => ({
  pools: { [THAD]: tokenPools("inactive-source/token-pools-inactive.json") },
  poolCandles: [
    ...candles("pool-ohlcv/dead-pool-second.json"),
    ...candles("pricing2/ohlcv-thad-dead-minute.json"),
    ...candles("pricing2/ohlcv-thad-dead-hour.json"),
  ],
});

describe("candle (AC2)", () => {
  it("second: the second candle containing the airdrop's block time", () => {
    const e = recordedEvent("4m1FH6FJvz");
    expect(e.kind).toBe("airdrop_like");
    const leg = e.legs.find((l) => l.mint === XSC9QV)!;
    const evidence: PricingEvidence = {
      pools: { [XSC9QV]: tokenPools("pricing2/token-pools-xsc9qv.json") },
      poolCandles: [...candles("pricing2/ohlcv-xsc9qv-airdrop-second.json"), ...candles("pricing2/ohlcv-xsc9qv-airdrop-minute.json")],
    };
    const p = assignPrice(e, e.legs, evidence).find((x) => x.n === leg.n)!;
    expect(p.assignment.tier).toBe("candle");
    const c = p.receipt!.candle!;
    expect(c).toMatchObject({ pool: "49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6", timeframe: "second:1", ts: e.blockTime.toISOString(), why: CANDLE_TIER_LADDER[0].why });
    expect([c.open, c.high, c.low, c.close].every((v) => typeof v === "string" && v.length > 0)).toBe(true);
    expect(p.assignment.usdUnitPrice).toBe(c.close);
    // Pools where Xsc9qv is the quote token are rejected: their candles price the other token.
    expect(p.receipt!.poolChoice!.rejected).toEqual(expect.arrayContaining([
      { pool: "B4VFURUHHzyt8YzBGBV9jiarBvjh1EbMAbRNBnNqaxUD", reason: expect.stringContaining("not this pool's base token") },
    ]));
  });

  it("minute: no second candle contains the time, the minute candle does", () => {
    const { event, leg } = thadProbe("2024-04-22T05:52:45Z");
    const p = candleForLeg(event, leg, thadEvidence())!;
    expect(p.assignment.tier).toBe("candle");
    expect(p.receipt!.candle).toMatchObject({ pool: THAD_POOL, timeframe: "minute:1", ts: "2024-04-22T05:52:00.000Z", why: CANDLE_TIER_LADDER[1].why });
  });

  it("hour: neither a second nor a minute candle contains the time, the hour candle does", () => {
    const { event, leg } = thadProbe("2024-04-22T05:30:00Z");
    const p = candleForLeg(event, leg, thadEvidence())!;
    expect(p.receipt!.candle).toMatchObject({ pool: THAD_POOL, timeframe: "hour:1", ts: "2024-04-22T05:00:00.000Z", why: CANDLE_TIER_LADDER[2].why });
    expect(p.receipt!.poolChoice).toMatchObject({ chosen: THAD_POOL });
  });

  it("no candle contains the time: no price (never the nearest candle)", () => {
    const { event, leg } = thadProbe("2024-04-22T07:30:00Z");
    expect(candleForLeg(event, leg, thadEvidence())).toBeNull();
  });

  it("records the timeframe and why in every candle receipt", () => {
    for (const iso of ["2024-04-22T05:52:30Z", "2024-04-22T05:52:45Z", "2024-04-22T05:30:00Z"]) {
      const { event, leg } = thadProbe(iso);
      const r = candleForLeg(event, leg, thadEvidence())!.receipt!;
      expect(CANDLE_TIER_LADDER.map((x) => x.timeframe)).toContain(r.candle!.timeframe);
      expect(r.candle!.why).toBe(CANDLE_TIER_LADDER.find((x) => x.timeframe === r.candle!.timeframe)!.why);
    }
  });
});
