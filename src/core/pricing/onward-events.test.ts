// M4-10 AC5 (pricing boundary): two events with one signature, the swap (ixIndex 0) and its onward transfer_out
// (ixIndex 4) of `4pcL2Hj8…`, are planned and priced under their own `signature:ixIndex` keys. The transfer_out's
// USDC leg is priced by the normal chain: stable_reference, from the recorded usd-coin hourly chart.
import { describe, expect, it } from "vitest";
import { onwardEvents, onwardPrices, USD_COIN_CHART_WINDOW } from "../../../tests/helpers/onward-events";
import { CG_FIXTURES_ABSENT, hasCgFixtures } from "../../../tests/helpers/cg-fixtures";
import { coinChartRequest, eventKey, planRequests, type DoneRequest } from "./plan-requests";
import { USDC_MINT } from "./reference-assets";

describe("two events, one signature: pricing (M4-10)", () => {
  const events = onwardEvents();
  const [swap, send] = events;

  it("the swap and its transfer_out carry distinct event keys", () => {
    expect(events.map((e) => e.kind)).toEqual(["swap", "transfer_out"]);
    expect(events.map(eventKey)).toEqual([`${swap!.signature}:0`, `${swap!.signature}:4`]);
  });

  it("the transfer_out's USDC leg is priced by stable_reference with a receipt; every leg gets exactly one assignment", ({ skip }) => {
    skip(!hasCgFixtures, CG_FIXTURES_ABSENT);
    const priced = onwardPrices();
    const sendPrice = priced[1]!.prices;
    expect(sendPrice).toHaveLength(1);
    expect(sendPrice[0]!.assignment.tier).toBe("stable_reference");
    expect(sendPrice[0]!.assignment.usdUnitPrice).not.toBeNull();
    expect(sendPrice[0]!.receipt?.source).toBe("coin_price");
    // Keyed the way the price step and the events API key legs (signature:ixIndex:n): no two legs share a key.
    const legKeys = priced.flatMap(({ event, prices }) => prices.map((p) => `${eventKey(event)}:${p.n}`));
    expect(legKeys).toEqual([`${swap!.signature}:0:0`, `${swap!.signature}:0:1`, `${swap!.signature}:0:2`, `${swap!.signature}:4:0`]);
    expect(new Set(legKeys).size).toBe(legKeys.length);
  });

  it("the planner asks for the usd-coin chart cell already recorded for this wallet, and marks only the transfer_out waiting when it fails", () => {
    const t = send!.blockTime.getTime() / 1000;
    const r = coinChartRequest(USDC_MINT, t);
    expect({ from: r.from, to: r.to }).toEqual(USD_COIN_CHART_WINDOW);
    const input = { wallet: "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj", events: [send!], evidenceFor: () => ({}), poolsOf: () => undefined };
    const plan = planRequests({ ...input, done: [] });
    expect(plan.requests.filter((q) => q.kind === "coin_chart").map((q) => q.key)).toEqual([r.key]);
    const failed: DoneRequest[] = [{ request: r, ok: false }];
    expect([...planRequests({ ...input, done: failed }).waiting]).toEqual([eventKey(send!)]);
  });
});
