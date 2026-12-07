// Pool choice (M2-05): which of a token's pools prices it at a given time. The pools come from
// `tokenPools(mint, { includeInactive: true })`, so inactive and bonding-curve (pump-fun, launchpad) pools are
// in the list. Pure: the event time is the only clock.
//   1. Keep pools that existed at the event time (`pool_created_at` ≤ t).
//   2. For candles, keep pools whose base token is the mint: OHLCV prices the base token.
//   3. A bonding curve comes first before its `launchpad_details.completed_at`; after it, the bonding curve is
//      rejected and the pool it migrated to comes first.
//   4. Then the rest by reserve, highest first. The caller takes the first pool that has evidence (a candle
//      containing the time, or trades), and records the choice and every rejected pool in the receipt.
import { cmp, parseDecimal, rational, type Rational } from "./rational";
import type { PoolChoiceReceipt, PoolEvidence } from "./types";

export interface PoolChoiceOptions {
  /** Require the mint to be the pool's base token (candles). Trades price either side, so same_block does not. */
  needBase: boolean;
}

export interface PoolOrder {
  /** Eligible pools, best first. */
  ordered: PoolEvidence[];
  /** Why each eligible pool is where it is, by address. */
  why: ReadonlyMap<string, string>;
  /** Pools ruled out before any evidence is looked at. */
  rejected: { pool: string; reason: string }[];
}

function reserveOf(pool: PoolEvidence): Rational {
  try {
    return pool.reserveUsd === null ? rational(0n) : parseDecimal(pool.reserveUsd);
  } catch {
    return rational(0n);
  }
}

const byReserve = (a: PoolEvidence, b: PoolEvidence): number =>
  cmp(reserveOf(b), reserveOf(a)) || (a.address < b.address ? -1 : a.address > b.address ? 1 : 0);

/** Orders a token's pools for an event at `at`. */
export function orderPools(mint: string, at: Date, pools: readonly PoolEvidence[], options: PoolChoiceOptions): PoolOrder {
  const rejected: { pool: string; reason: string }[] = [];
  const kept: PoolEvidence[] = [];
  const seen = new Set<string>();
  for (const p of pools) {
    if (seen.has(p.address)) continue;
    seen.add(p.address);
    if (p.createdAt.getTime() > at.getTime()) rejected.push({ pool: p.address, reason: `created after the event (${p.createdAt.toISOString()})` });
    else if (options.needBase && p.baseToken !== mint) rejected.push({ pool: p.address, reason: "the token is not this pool's base token, so its candles price another token" });
    else kept.push(p);
  }
  const why = new Map<string, string>();
  const preferred: PoolEvidence[] = [];
  const graduatedAway = new Set<string>();
  for (const p of kept) {
    const lp = p.launchpad;
    if (!lp) continue;
    const done = lp.completedAt;
    if (done && at.getTime() >= done.getTime()) {
      graduatedAway.add(p.address);
      rejected.push({ pool: p.address, reason: `bonding curve graduated at ${done.toISOString()}, before the event` });
      const migrated = kept.find((q) => q.address === lp.migratedTo);
      if (migrated && !preferred.includes(migrated)) {
        preferred.push(migrated);
        why.set(migrated.address, `migrated pool of the bonding curve ${p.address}, after its graduation at ${done.toISOString()}`);
      }
    } else {
      preferred.push(p);
      why.set(p.address, done ? `bonding curve, before its graduation at ${done.toISOString()}` : "bonding curve, not graduated");
    }
  }
  const rest = kept.filter((p) => !graduatedAway.has(p.address) && !preferred.includes(p)).sort(byReserve);
  for (const p of rest) why.set(p.address, `highest reserve among the remaining pools (reserve_in_usd ${p.reserveUsd ?? "unknown"})`);
  return { ordered: [...preferred.filter((p) => !graduatedAway.has(p.address)), ...rest], why, rejected };
}

/**
 * Walks the ordered pools and returns the first one `hasEvidence` accepts, with the receipt of the choice:
 * pools skipped for lack of evidence are listed as rejected too.
 */
export function choosePool<T>(order: PoolOrder, evidenceFor: (pool: PoolEvidence) => T | null, missing: string): { pool: PoolEvidence; found: T; receipt: PoolChoiceReceipt } | null {
  const skipped: { pool: string; reason: string }[] = [];
  for (const pool of order.ordered) {
    const found = evidenceFor(pool);
    if (found === null) {
      skipped.push({ pool: pool.address, reason: missing });
      continue;
    }
    return {
      pool,
      found,
      receipt: { chosen: pool.address, reason: order.why.get(pool.address) ?? "", rejected: [...order.rejected, ...skipped] },
    };
  }
  return null;
}
