// BL-01 7482701452: which FX windows the dead-token pages load. Only last trades with no stored rate (`fx_gap`) count;
// hours within 100 days share one window; USD and fully-rated pages need none.
import { describe, expect, it } from "vitest";
import { lastTradeFxWindows } from "./fx-windows";

const gap = (iso: string | null) => ({ lastTradeAt: iso ? new Date(iso) : null, value: { fx: "fx_gap" as const } });
const ok = (iso: string) => ({ lastTradeAt: new Date(iso), value: { fx: "ok" as const } });

describe("lastTradeFxWindows", () => {
  it("one window per group of missing last-trade hours within 100 days, floored to the hour", () => {
    const windows = lastTradeFxWindows("inr", [gap("2024-04-22T05:52:30Z"), gap("2026-10-06T14:21:13Z"), gap("2026-11-30T12:54:55Z"), ok("2026-11-22T13:25:02Z")]);
    expect(windows).toEqual([
      { from: new Date("2024-04-22T05:00:00Z"), to: new Date("2024-04-22T05:00:00Z") },
      { from: new Date("2026-10-06T14:00:00Z"), to: new Date("2026-11-30T12:00:00Z") },
    ]);
  });

  it("the same hour twice is one window", () => {
    expect(lastTradeFxWindows("eur", [gap("2026-10-06T14:21:13Z"), gap("2026-10-06T14:59:00Z")])).toHaveLength(1);
  });

  it("USD needs no rate: no window, even for a gap", () => {
    expect(lastTradeFxWindows("usd", [gap("2024-04-22T05:52:30Z")])).toEqual([]);
  });

  it("no window when every rate is stored, or a value has no USD amount (no price, nothing to convert)", () => {
    expect(lastTradeFxWindows("inr", [ok("2026-11-22T13:25:02Z"), { lastTradeAt: new Date("2026-11-01T00:00:00Z"), value: { fx: null } }, gap(null)])).toEqual([]);
  });
});
