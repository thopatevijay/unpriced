import { describe, expect, it } from "vitest";
import { windowBucket, type BucketConfig } from "./rate-bucket";

/**
 * The bucket's own arithmetic (least(capacity, tokens + elapsed × refill), take when ≥ 1), driven by a client that
 * takes the moment a token is there, from a full bucket. Returns the most grants seen in any window.
 */
function peakGrants(config: BucketConfig, windowMs: number, runMs: number): number {
  let tokens = config.capacity;
  const grants: number[] = [];
  for (let t = 0; t <= runMs; t++) {
    tokens = Math.min(config.capacity, tokens + config.refillPerSecond / 1000);
    // Postgres numeric is exact; the epsilon only absorbs float drift in this simulation.
    while (tokens >= 1 - 1e-9) {
      tokens -= 1;
      grants.push(t);
    }
  }
  let peak = 0;
  for (let i = 0, j = 0; j < grants.length; j++) {
    while (grants[j]! - grants[i]! >= windowMs) i++;
    peak = Math.max(peak, j - i + 1);
  }
  return peak;
}

describe("windowBucket (M4-07, BL-01)", () => {
  it("never admits more than the limit in any window, from a full bucket", () => {
    expect(peakGrants(windowBucket(9, 1), 1000, 10_000)).toBeLessThanOrEqual(9);
    expect(peakGrants(windowBucket(450, 60), 60_000, 300_000)).toBeLessThanOrEqual(450);
  });

  it("still delivers the limit's sustained rate, less one token per window", () => {
    expect(windowBucket(9, 1).refillPerSecond).toBe(8);
    expect(windowBucket(450, 60).refillPerSecond * 60).toBeCloseTo(449, 9);
    expect(peakGrants(windowBucket(9, 1), 1000, 10_000)).toBeGreaterThanOrEqual(8);
  });

  it("the old shape (capacity = one window's rate) overshoots: the bug M4-07 measured", () => {
    expect(peakGrants({ capacity: 9, refillPerSecond: 9 }, 1000, 10_000)).toBeGreaterThan(9);
    expect(peakGrants({ capacity: 7.5, refillPerSecond: 7.5 }, 60_000, 300_000)).toBeGreaterThan(450);
  });

  it("refuses a limit below 1 or a non-positive window", () => {
    expect(() => windowBucket(0, 1)).toThrow(RangeError);
    expect(() => windowBucket(9, 0)).toThrow(RangeError);
  });
});
