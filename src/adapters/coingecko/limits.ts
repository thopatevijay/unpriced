// CoinGecko limits (ADR 0006, ADR 0009, docs/budget.md): the shared Postgres token bucket every
// function instance and scan draws from, and the per-scan call cap.
import { takeTokens, windowBucket, type AnyDb } from "@/adapters/db";
import { sleepReal } from "@/adapters/http/retry";
import { parsePositiveInt } from "@/core/scans/limits";

export const COINGECKO_BUCKET_KEY = "coingecko";
/** Analyst allows 500 RPM; the default leaves 10% headroom for the judges' week and manual checks. */
export const DEFAULT_CG_RPM = 450;
/** ≈ 2.3× the 170 calls M0-04 measured for a median scan. */
export const DEFAULT_SCAN_MAX_CG_CALLS = 400;

export function resolveCgRpm(raw: string | undefined): number {
  return parsePositiveInt(raw, DEFAULT_CG_RPM);
}

export function resolveScanMaxCgCalls(raw: string | undefined): number {
  return parsePositiveInt(raw, DEFAULT_SCAN_MAX_CG_CALLS);
}

/**
 * Waits until the `coingecko` bucket grants one call and returns the grant's database time. The bucket holds one
 * token and refills the rest of the minute's budget evenly, so no 60-second window ever sees more than `rpm`
 * calls, across every instance (M4-07 measured 457 in 60 s at 450 RPM with the old 1-second burst).
 */
export function coingeckoBucket(
  db: AnyDb,
  rpm: number,
  sleep: (ms: number) => Promise<void> = sleepReal,
  random: () => number = Math.random,
): () => Promise<Date> {
  const config = windowBucket(rpm, 60);
  return async () => {
    for (;;) {
      const take = await takeTokens(db, COINGECKO_BUCKET_KEY, config);
      if (take.allowed) return take.at;
      // Jittered wait so waiters on many instances do not retry in lockstep.
      await sleep((take.retryAfterSeconds ?? 1) * 1000 * (0.25 + 0.75 * random()));
    }
  };
}
