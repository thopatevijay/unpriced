import { takeTokens, type AnyDb } from "@/adapters/db";
import { parsePositiveInt } from "@/core/scans/limits";

// The shared Helius rate limit (ADR 0009): one Postgres token bucket for every function instance and
// scan, so concurrent scans never exceed the plan's RPS together. Helius Free allows 10 RPS; default 9.
export const HELIUS_BUCKET_KEY = "helius:global";
export const DEFAULT_HELIUS_RPS = 9;

export function resolveHeliusRps(raw: string | undefined): number {
  return parsePositiveInt(raw, DEFAULT_HELIUS_RPS);
}

/** Waits until the bucket grants one call. */
export function heliusBucket(
  db: AnyDb,
  rps: number,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): () => Promise<void> {
  const config = { capacity: rps, refillPerSecond: rps };
  return async () => {
    for (;;) {
      const take = await takeTokens(db, HELIUS_BUCKET_KEY, config);
      if (take.allowed) return;
      await sleep((take.retryAfterSeconds ?? 1) * 1000);
    }
  };
}
