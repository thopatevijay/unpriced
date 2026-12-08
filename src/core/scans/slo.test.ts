import { describe, expect, it } from "vitest";
import { computeSlo, SLO_MAX_TX, SLO_TARGET_MS, waitingTooLong, WAITING_ALERT_MS, type SloScan } from "./slo";

const fast = (n: number, over: Partial<SloScan> = {}): SloScan[] =>
  Array.from({ length: n }, () => ({ status: "complete", txTotal: 100, durationMs: 60_000, ...over }));

describe("computeSlo", () => {
  it("0 eligible scans: no share, no breach", () => {
    expect(computeSlo([])).toEqual({ eligible: 0, withinTarget: 0, failed: 0, share: null, breach: false });
  });

  it("4 eligible scans all slow: below the minimum, so no breach", () => {
    const r = computeSlo(fast(4, { durationMs: 600_000 }));
    expect(r).toMatchObject({ eligible: 4, withinTarget: 0, share: 0, breach: false });
  });

  it("5 eligible scans with one slow: 80% is a breach", () => {
    const r = computeSlo([...fast(4), ...fast(1, { durationMs: 200_000 })]);
    expect(r).toMatchObject({ eligible: 5, withinTarget: 4, share: 0.8, breach: true });
  });

  it("5 eligible scans all fast: 100%, no breach", () => {
    expect(computeSlo(fast(5))).toMatchObject({ eligible: 5, withinTarget: 5, share: 1, breach: false });
  });

  it("100 eligible scans: 95 within target is exactly the target (no breach), 94 is a breach", () => {
    const at = computeSlo([...fast(95), ...fast(5, { durationMs: SLO_TARGET_MS + 1 })]);
    expect(at).toMatchObject({ eligible: 100, withinTarget: 95, share: 0.95, breach: false });
    const below = computeSlo([...fast(94), ...fast(5, { durationMs: SLO_TARGET_MS + 1 }), ...fast(1, { status: "failed", durationMs: 1_000 })]);
    expect(below).toMatchObject({ eligible: 100, withinTarget: 94, failed: 1, share: 0.94, breach: true });
  });

  it("boundary: exactly 180 s meets the target, 180.001 s does not", () => {
    expect(computeSlo(fast(1, { durationMs: 180_000 })).withinTarget).toBe(1);
    expect(computeSlo(fast(1, { durationMs: 180_001 })).withinTarget).toBe(0);
  });

  it("only finished scans with ≤ 2k transactions are eligible; failed counts against; partial counts for", () => {
    const r = computeSlo([
      ...fast(1, { txTotal: SLO_MAX_TX }),
      ...fast(1, { txTotal: SLO_MAX_TX + 1 }),
      ...fast(1, { status: "partial" }),
      ...fast(1, { status: "pricing" }),
      ...fast(1, { status: "waiting_for_data" }),
      ...fast(1, { status: "failed", durationMs: null }),
      ...fast(1, { durationMs: null }),
    ]);
    expect(r).toMatchObject({ eligible: 3, withinTarget: 2, failed: 1 });
  });
});

describe("waitingTooLong", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  it("is false when not waiting or within 10 minutes, true after", () => {
    expect(waitingTooLong(null, now)).toBe(false);
    expect(waitingTooLong(new Date(now.getTime() - WAITING_ALERT_MS), now)).toBe(false);
    expect(waitingTooLong(new Date(now.getTime() - WAITING_ALERT_MS - 1), now)).toBe(true);
  });
});
