import { eq, sql } from "drizzle-orm";
import { rateBuckets } from "@/db/schema";
import type { AnyDb } from "./types";

// Generic Postgres token bucket (ADR 0009). One row per key in `rate_buckets`; a take is ONE atomic
// statement (INSERT … ON CONFLICT DO UPDATE … WHERE … RETURNING), so concurrent requests on any instance
// can never overspend: Postgres locks the row and re-checks the WHERE on its latest version.
// Used by the per-IP limits; the vendor limits (CoinGecko, Helius, the RPC proxy) use the sliding-window log
// `takeWindow` (ADR 0017) and the daily scan cap uses `incrementCapped`, both below on the same table.

export interface BucketConfig {
  /** Maximum tokens (and the starting balance of a new key). */
  capacity: number;
  /** Tokens added per second; 0 means the bucket never refills (use a key that rotates, e.g. per day). */
  refillPerSecond: number;
}

/** A vendor rate limit kept as a sliding-window log (ADR 0017): at most `limit` grants in any `spanSeconds`. */
export interface WindowLimit {
  limit: number;
  /** The vendor's window. */
  windowSeconds: number;
  /** The logged window: `windowSeconds` plus a guard for the spread of grant → arrival delays (ADR 0017). */
  spanSeconds: number;
}

/** Largest guard added to a vendor window; a window under 5 s gets a tenth of itself. */
export const WINDOW_GUARD_MAX_SECONDS = 0.5;
/** Shortest wait a refused take reports, so waiters on many instances do not spin on the row. */
export const WINDOW_MIN_WAIT_SECONDS = 0.05;

/**
 * A vendor rate limit that never admits more than `limit` takes in any window of `windowSeconds` (M4-07, BL-01), and
 * still lets the first `limit` through at once. A token bucket of capacity C must refill at (limit − C)/window to
 * hold the limit, so it trades burst for throughput; the log holds exactly `limit` per span and needs neither.
 * The span adds a guard (≤ 0.5 s, a tenth of a short window) so the bound holds where the vendor counts arrivals.
 */
export function windowBucket(limit: number, windowSeconds: number): WindowLimit {
  if (!(limit >= 1) || !(windowSeconds > 0)) throw new RangeError(`windowBucket: limit ${limit} per ${windowSeconds} s`);
  const guard = Math.min(WINDOW_GUARD_MAX_SECONDS, windowSeconds / 10);
  return { limit: Math.floor(limit), windowSeconds, spanSeconds: windowSeconds + guard };
}

export type TakeResult =
  | { allowed: true; remaining: number; /** Database time of the grant (the take's `now()`). */ at: Date }
  | { allowed: false; /** Seconds until `cost` tokens are back (whole for a token bucket, exact for a window log); null when the bucket never refills. */ retryAfterSeconds: number | null };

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
 * One grant from a sliding-window log (ADR 0017) in ONE atomic statement: Postgres locks the row, keeps the grant
 * times still inside the span, and appends this grant only while fewer than `limit` remain, so no span ever holds
 * more than `limit` grants on any instance. Times are `clock_timestamp()` read after the row lock: a grant is
 * logged when it is decided, not when its statement started waiting. A refusal reports the exact wait until the
 * oldest grant leaves the span (at least WINDOW_MIN_WAIT_SECONDS).
 */
export async function takeWindow(db: AnyDb, key: string, config: WindowLimit): Promise<TakeResult> {
  const span = sql`(${String(config.spanSeconds)}::numeric * interval '1 second')`;
  const live = sql`FROM unnest(coalesce(${rateBuckets.grants}, '{}'::timestamptz[])) AS g WHERE g > clock_timestamp() - ${span}`;
  const liveCount = sql`(SELECT count(*) ${live})`;
  const limit = sql`${String(config.limit)}::int`;

  const [taken] = await db
    .insert(rateBuckets)
    .values({ key, tokens: String(config.limit - 1), refilledAt: sql`clock_timestamp()`, grants: sql`ARRAY[clock_timestamp()]` })
    .onConflictDoUpdate({
      target: rateBuckets.key,
      set: {
        grants: sql`array(SELECT g ${live} ORDER BY g) || clock_timestamp()`,
        tokens: sql`${limit} - 1 - ${liveCount}`,
        refilledAt: sql`clock_timestamp()`,
      },
      setWhere: sql`${liveCount} < ${limit}`,
    })
    .returning({ tokens: rateBuckets.tokens, at: rateBuckets.refilledAt });
  if (taken) return { allowed: true, remaining: Number(taken.tokens), at: taken.at };

  // The (count − limit + 1)-th oldest live grant frees the slot; the limit may have been lowered since it was logged.
  const [row] = await db
    .select({
      wait: sql<string | null>`(SELECT extract(epoch from (g + ${span} - clock_timestamp())) ${live} ORDER BY g OFFSET greatest(0, ${liveCount} - ${limit}) LIMIT 1)`,
    })
    .from(rateBuckets)
    .where(eq(rateBuckets.key, key));
  const wait = Number(row?.wait ?? 0);
  return { allowed: false, retryAfterSeconds: Math.max(WINDOW_MIN_WAIT_SECONDS, Number.isFinite(wait) ? wait : 0) };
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
