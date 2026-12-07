// M2-07: the events cursor carries the value-at-stake sort key, so pages ordered by value descending (unpriced
// last, then oldest first) resume exactly where the last page ended.
import { describe, expect, it } from "vitest";
import { compareDecimal } from "@/app/api/scans/events-body";
import { decodeEventCursor, encodeEventCursor, eventsQuerySchema } from "@/core/scans/api-schemas";

const SIG = "3NeYBqjVMqDEHg3mmKkDgyBuRhR4Au4ZZNoXujKF7obW2VVKd2kqaZdwz7uuTgtgYb2i22FzwzR2eci4PAbVEjg8";

describe("event cursor", () => {
  it("round-trips a priced and an unpriced position", () => {
    for (const valueUsd of ["30.990000000000000000000000", "0", "123456789012.5", null]) {
      const c = { valueUsd, blockTime: new Date("2026-12-05T10:34:22Z"), signature: SIG, ixIndex: 3 };
      const encoded = encodeEventCursor(c);
      expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeEventCursor(encoded)).toEqual(c);
    }
  });

  it("rejects tampered or foreign cursors", () => {
    expect(decodeEventCursor("nope")).toBeNull();
    expect(decodeEventCursor(btoa(`1e5|1796466862000|${SIG}|0`))).toBeNull();
    expect(decodeEventCursor(btoa(`1796466862000.${SIG}.0`))).toBeNull();
  });
});

describe("events query", () => {
  it("parses view, tiers, reason and leg; rejects unknown values", () => {
    expect(eventsQuerySchema.parse({ view: "fix", tier: "own_fill,candle,own_fill", reason: "budget", leg: "42" })).toMatchObject({
      view: "fix",
      tier: ["own_fill", "candle"],
      reason: "budget",
      leg: 42,
    });
    expect(eventsQuerySchema.parse({}).view).toBe("all");
    expect(eventsQuerySchema.safeParse({ tier: "own_fill,guess" }).success).toBe(false);
    expect(eventsQuerySchema.safeParse({ reason: "fx_gap" }).success).toBe(false);
    expect(eventsQuerySchema.safeParse({ leg: "-1" }).success).toBe(false);
  });
});

describe("compareDecimal", () => {
  it("compares exact decimals of any scale", () => {
    expect(compareDecimal("7.86953342711470443756698876867234151018925", "7.8695334271147044375669887686743398254")).toBe(-1);
    expect(compareDecimal("0.10", "0.1")).toBe(0);
    expect(compareDecimal("2", "10")).toBe(-1);
  });
});
