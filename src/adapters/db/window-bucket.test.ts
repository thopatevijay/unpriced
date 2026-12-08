import { describe, expect, it } from "vitest";
import { WINDOW_GUARD_MAX_SECONDS, windowBucket, type BucketConfig, type WindowLimit } from "./rate-bucket";

// The arithmetic behind ADR 0017, on a millisecond clock, with clients that take the moment a slot is free.
// `takeWindow` runs the same rule in SQL (grant while fewer than `limit` grants are newer than now − span); its
// Postgres behaviour is in take-window.test.ts.

/** Grant times (ms) of the sliding-window log rule, with a taker waiting at every ms, over `runMs`. */
function logGrants(config: WindowLimit, runMs: number): number[] {
  const span = config.spanSeconds * 1000;
  const grants: number[] = [];
  let oldest = 0;
  for (let t = 0; t <= runMs; t++) {
    while (oldest < grants.length && grants[oldest]! <= t - span) oldest++;
    while (grants.length - oldest < config.limit) grants.push(t);
  }
  return grants;
}

/** Grant times (ms) of a token bucket (least(capacity, tokens + elapsed × refill), take when ≥ 1), from full. */
function bucketGrants(config: BucketConfig, runMs: number): number[] {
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
  return grants;
}

/** Most times in any (x − windowMs, x], the way the replay server counts arrivals (tests/e2e/replay-server.ts). */
function peak(times: readonly number[], windowMs: number): number {
  const sorted = [...times].sort((a, b) => a - b);
  let best = 0;
  for (let i = 0, j = 0; j < sorted.length; j++) {
    while (sorted[j]! - sorted[i]! >= windowMs) i++;
    best = Math.max(best, j - i + 1);
  }
  return best;
}

/** mulberry32, so the delay draws are reproducible. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HELIUS = windowBucket(9, 1);
const COINGECKO = windowBucket(450, 60);

describe("windowBucket (ADR 0017, BL-01 7508624170)", () => {
  it("logs the vendor window plus a guard of at most 0.5 s (a tenth of a short window)", () => {
    expect(HELIUS).toEqual({ limit: 9, windowSeconds: 1, spanSeconds: 1.1 });
    expect(COINGECKO).toEqual({ limit: 450, windowSeconds: 60, spanSeconds: 60 + WINDOW_GUARD_MAX_SECONDS });
  });

  it("boundary: no window of the vendor's length (or of the span) ever holds more than the limit", () => {
    for (const [config, runMs] of [[HELIUS, 20_000], [COINGECKO, 400_000], [windowBucket(1, 1), 10_000]] as const) {
      const grants = logGrants(config, runMs);
      expect(peak(grants, config.spanSeconds * 1000)).toBe(config.limit);
      expect(peak(grants, config.windowSeconds * 1000)).toBe(config.limit);
    }
  });

  it("lets the first `limit` calls through at once (the burst capacity 1 took away)", () => {
    expect(logGrants(HELIUS, 0)).toHaveLength(9);
    expect(logGrants(COINGECKO, 0)).toHaveLength(450);
    expect(bucketGrants({ capacity: 1, refillPerSecond: 8 }, 0)).toHaveLength(1);
  });

  it("sustains limit / span: more than the capacity-1 bucket for Helius, within 1% of the limit for CoinGecko", () => {
    const rate = (grants: number[], runMs: number) => grants.length / (runMs / 1000);
    expect(rate(logGrants(HELIUS, 600_000), 600_000)).toBeCloseTo(9 / 1.1, 1);
    expect(rate(logGrants(HELIUS, 60_000), 60_000)).toBeGreaterThan(rate(bucketGrants({ capacity: 1, refillPerSecond: 8 }, 60_000), 60_000));
    expect(rate(logGrants(COINGECKO, 600_000), 600_000)).toBeGreaterThan(0.99 * 7.5);
  });

  it("holds the limit on arrivals when grant → arrival delays spread by up to the guard", () => {
    for (const [config, runMs, seed] of [[HELIUS, 30_000, 1], [COINGECKO, 400_000, 2]] as const) {
      const random = seeded(seed);
      const guardMs = (config.spanSeconds - config.windowSeconds) * 1000;
      const arrivals = logGrants(config, runMs).map((g) => g + 40 + random() * guardMs);
      expect(peak(arrivals, config.windowSeconds * 1000)).toBeLessThanOrEqual(config.limit);
    }
  });

  it("a token bucket of capacity C holds the limit only at refill (limit − C)/window, for every C", () => {
    for (const c of [1, 3, 9]) expect(peak(bucketGrants({ capacity: c, refillPerSecond: 9 - c }, 20_000), 1000)).toBeLessThanOrEqual(9);
    // The pre-M4-07 shape (capacity = one window's rate) overshoots: the bug M4-07 measured.
    expect(peak(bucketGrants({ capacity: 9, refillPerSecond: 9 }, 10_000), 1000)).toBeGreaterThan(9);
    expect(peak(bucketGrants({ capacity: 7.5, refillPerSecond: 7.5 }, 300_000), 60_000)).toBeGreaterThan(450);
  });

  it("refuses a limit below 1 or a non-positive window", () => {
    expect(() => windowBucket(0, 1)).toThrow(RangeError);
    expect(() => windowBucket(9, 0)).toThrow(RangeError);
  });
});
