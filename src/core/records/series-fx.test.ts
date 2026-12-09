// BL-01 7524241395: the dead-token chart's daily volumes in the chosen fiat, each day at the stored hourly rate at its
// start (00:00 UTC), exact decimals; any missing day keeps the whole series in USD and names the hours to load.
import { describe, expect, it } from "vitest";
import type { FxRate } from "../pricing/fx";
import { seriesFxWindows } from "./fx-windows";
import { seriesInFiat, seriesRateTime } from "./series-fx";

const POINTS = [
  { day: "2024-03-14", volume: "934.12" },
  { day: "2024-04-22", volume: "0.06" },
];
const rate = (iso: string, usdToFiat: string): FxRate => ({ hour: new Date(iso), usdToFiat });

describe("seriesInFiat", () => {
  it("USD: the stored volumes, unchanged", () => {
    expect(seriesInFiat(POINTS, "usd", [])).toEqual({ fx: "ok", fiat: "usd", points: POINTS });
  });

  it("each day × the rate at 00:00 UTC that day, exact (no float)", () => {
    const rates = [rate("2024-03-14T00:00:00Z", "83.1"), rate("2024-04-22T00:00:00Z", "83.45"), rate("2024-04-22T05:00:00Z", "99")];
    expect(seriesInFiat(POINTS, "inr", rates)).toEqual({
      fx: "ok",
      fiat: "inr",
      points: [
        { day: "2024-03-14", volume: "77625.372" },
        { day: "2024-04-22", volume: "5.007" },
      ],
    });
  });

  it("a rate up to 2 h before the day start counts (the 2-hour rule); one after it does not", () => {
    const r = seriesInFiat([POINTS[0]!], "inr", [rate("2024-03-13T22:00:00Z", "2"), rate("2024-03-14T01:00:00Z", "3")]);
    expect(r).toEqual({ fx: "ok", fiat: "inr", points: [{ day: "2024-03-14", volume: "1868.24" }] });
  });

  it("any day without a rate: the whole series stays in USD and names the missing day starts", () => {
    const r = seriesInFiat(POINTS, "inr", [rate("2024-03-14T00:00:00Z", "83.1")]);
    expect(r).toEqual({ fx: "fx_gap", fiat: "usd", asked: "inr", points: POINTS, missing: [seriesRateTime("2024-04-22")] });
  });
});

describe("seriesFxWindows", () => {
  it("missing day starts within 100 days share one window; USD needs none", () => {
    const days = ["2025-10-31", "2026-05-18", "2026-06-30", "2026-08-25", "2026-10-06"].map(seriesRateTime);
    expect(seriesFxWindows("inr", days)).toEqual([
      { from: seriesRateTime("2025-10-31"), to: seriesRateTime("2025-10-31") },
      { from: seriesRateTime("2026-05-18"), to: seriesRateTime("2026-08-25") },
      { from: seriesRateTime("2026-10-06"), to: seriesRateTime("2026-10-06") },
    ]);
    expect(seriesFxWindows("usd", days)).toEqual([]);
  });
});
