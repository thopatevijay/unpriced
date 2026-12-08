import { eq, sql } from "drizzle-orm";
import { rateBuckets } from "@/db/schema";
import type { AnyDb } from "./types";

// Generic Postgres token bucket (ADR 0009). One row per key in `rate_buckets`; a take is ONE atomic
// statement (INSERT … ON CONFLICT DO UPDATE … WHERE … RETURNING), so concurrent requests on any instance
// can never overspend: Postgres locks the row and re-checks the WHERE on its latest version.
// Used by the per-IP scan limit (M1-02), Helius (M1-03) and CoinGecko (M2-02); the daily scan cap uses
// `incrementCapped` below on the same table.

export interface BucketConfig {
  /** Maximum tokens (and the starting balance of a new key). */
  capacity: number;
  /** Tokens added per second; 0 means the bucket never refills (use a key that rotates, e.g. per day). */
  refillPerSecond: number;
}

/**
 * A vendor rate limit as a bucket that never admits more than `limit` takes in any window of `windowSeconds`
 * (M4-07, BL-01). A token bucket admits up to `capacity + refillPerSecond × window` in a window, so the capacity is
 * one token and the rest of the limit refills evenly over the window: 9 RPS → 1 + 8/s; 450 RPM → 1 + 449/60 s.
 */
export function windowBucket(limit: number, windowSeconds: number): BucketConfig {
  if (!(limit >= 1) || !(windowSeconds > 0)) throw new RangeError(`windowBucket: limit ${limit} per ${windowSeconds} s`);
  return { capacity: 1, refillPerSecond: (limit > 1 ? limit - 1 : 0.5) / windowSeconds };
}

export type TakeResult =
  | { allowed: true; remaining: number; /** Database time of the grant (the take's `now()`). */ at: Date }
  | { allowed: false; /** Seconds until `cost` tokens are back; null when the bucket never refills. */ retryAfterSeconds: number | null };

export async function takeTokens(db: AnyDb, key: string, config: BucketConfig, cost = 1): Promise<TakeResult> {
  if (!(cost > 0) || cost > config.capacity) throw new RangeError(`takeTokens: cost ${cost} outside (0, capacity]`);
  const capacity = sql`${String(config.capacity)}::numeric`;
  const rate = sql`${String(config.refillPerSecond)}::numeric`;
  const costSql = sql`${String(cost)}::numeric`;
  // Balance now: the stored balance plus refill since `refilled_at`, never above capacity. DB clock only.
  const available = sql`least(${capacity}, ${rateBuckets.tokens} + extract(epoch from (now() - ${rateBuckets.refilledAt})) * ${rate})`;

  const [taken] = await db
    .insert(rateBuckets)
    .values({ key, tokens: String(config.capacity - cost) })
    .onConflictDoUpdate({
      target: rateBuckets.key,
      set: { tokens: sql`${available} - ${costSql}`, refilledAt: sql`now()` },
      setWhere: sql`${available} >= ${costSql}`,
    })
    .returning({ tokens: rateBuckets.tokens, at: rateBuckets.refilledAt });
  if (taken) return { allowed: true, remaining: Number(taken.tokens), at: taken.at };

  if (config.refillPerSecond <= 0) return { allowed: false, retryAfterSeconds: null };
  const [row] = await db
    .select({ available: sql<string>`${available}` })
    .from(rateBuckets)
    .where(eq(rateBuckets.key, key));
  const deficit = cost - Number(row?.available ?? 0);
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(deficit / config.refillPerSecond)) };
}

/**
 * A capped counter on the same table (`tokens` holds the count USED): adds `cost` only while the total
 * stays ≤ `limit`, in one atomic statement. Unlike a never-refilling bucket, the limit is read at call
 * time, so raising or lowering it (e.g. the daily scan cap, M4-05) takes effect at once. Use a key that
 * rotates (e.g. per UTC day). Returns the new count, or null when the limit is reached.
 */
export async function incrementCapped(db: AnyDb, key: string, limit: number, cost = 1): Promise<number | null> {
  if (!(cost > 0)) throw new RangeError(`incrementCapped: cost ${cost} must be > 0`);
  if (cost > limit) return null;
  const costSql = sql`${String(cost)}::numeric`;
  const [row] = await db
    .insert(rateBuckets)
    .values({ key, tokens: String(cost) })
    .onConflictDoUpdate({
      target: rateBuckets.key,
      set: { tokens: sql`${rateBuckets.tokens} + ${costSql}`, refilledAt: sql`now()` },
      setWhere: sql`${rateBuckets.tokens} + ${costSql} <= ${String(limit)}::numeric`,
    })
    .returning({ tokens: rateBuckets.tokens });
  return row ? Number(row.tokens) : null;
}
