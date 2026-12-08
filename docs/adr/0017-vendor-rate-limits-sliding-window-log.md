# ADR 0017: Vendor rate limits as sliding-window logs in Postgres (amends ADR 0006, ADR 0009)

Status: accepted (2026-12-08, BL-01 7508624170, after #128)

## Context
ADR 0006 and 0009 share one Postgres token bucket per vendor (CoinGecko 450 RPM, Helius 9 RPS) across every function
instance. A token bucket of capacity C and refill r admits up to C + r × W calls in a window of W seconds. M4-07 measured
the overshoot (457 CoinGecko calls in 60 s, 16 Helius calls in 1 s) and #128 cut the capacity to 1 with refill
(limit − 1)/W. That holds the limit, but it removed the burst: every scan's first calls queue one at a time, refused
takes slept a rounded-up second, and the keyless e2e on `main` ran past its 10-minute CI timeout.

A bucket must pick C + r × W ≤ limit, so it trades burst (C) for throughput (r = (limit − C)/W). No choice of C gives
both.

## Decision
Vendor limits are sliding-window logs: `takeWindow(db, key, windowBucket(limit, W))` keeps the grant times still
inside the span in `rate_buckets.grants` (timestamptz[]) and appends one only while fewer than `limit` remain. It is one
`INSERT … ON CONFLICT DO UPDATE … WHERE … RETURNING` statement: Postgres locks the row, then checks and appends, and the
times are `clock_timestamp()` read after the lock. A refused take returns the exact wait until the oldest live grant
leaves the span (at least 50 ms).

- **Bound.** After each grant at time t, the span (t − S, t] holds at most `limit` grants. Any interval (x − S, x] that
  holds grants ends in a last grant t* ≤ x, and (x − S, x] ∩ grants ⊆ (t* − S, t*], so EVERY span holds at most `limit`,
  not just the first one. This needs grant times in lock order, which reading the clock after the row lock gives.
- **Guard.** Vendors and `tests/load` count arrivals, not grants. The span S is W plus a guard
  g = min(0.5 s, W/10). If each call's grant → arrival delay lies in [d, d + g], the arrivals in any W window come from
  grants in a span of W + g = S, so they number at most `limit`.
- **Throughput.** Steady `limit / S`: CoinGecko 450 per 60.5 s (7.44/s, 99.2% of the limit), Helius 9 per 1.1 s
  (8.18/s, above the capacity-1 bucket's 8/s). A bucket with the same guard reaches (limit − C)/S, always lower.
- **Burst.** The first `limit` calls go out at once.

Token buckets stay for the per-IP limits, where a burst then a refill is the intended shape.

## Alternatives rejected
- Capacity C with refill (limit − C)/W: holds the limit for every window, but each token of burst costs one call per
  window of throughput.
- A sliding-window counter (two fixed windows, weighted): an estimate; it can exceed the limit.
- A per-instance limiter: does not hold across serverless instances.

## Consequences
One nullable column on `rate_buckets` (migration 0011). The row holds at most `limit` timestamps (≤ 450 × 8 bytes).
Calls bunch at the start of a window rather than spreading evenly. A clock step backwards on the database could
misorder grant times. Cost to reverse: Low.
