// The scan's `recording` work (M3-01): one facts-only dead-market record per mint the wallet moved (spam and the
// reference assets SOL/USDC/USDT left out), upserted on `(scan_id, mint)`. Calls, through the market adapter (shared
// bucket, per-scan cap, breaker, receipts): `tokens/multi` (≤ 50 mints per call) for every mint; then, for each mint
// that data shows dead, token pools (inactive and bonding-curve pools included), `pool()` for its own launchpad pool,
// day OHLCV of the last-traded pool priced for this mint (`token=<mint>`, `ohlc_cache`), `trades/range` around its last trade (only on or after
// 2026-05-01) and token info. A token that is not dead keeps the tokens/multi facts only (the cap goes to the dead).
// The record also states the token's USD price at its last trade (M3-09): the trade's own price, or before 2026-05-01
// the day close of that candle series; 0 extra calls.
// A CoinGecko failure (5xx, timeout, cap, breaker, schema) marks only the facts it would have given, in that mint's
// `record_coverage`; the scan then ends `partial`, never `failed`. When the `tokens/multi` batch itself fails, the
// mints of that batch get no further requests (CoinGecko is failing; the cap is kept): every fact is in coverage.
// With no key configured nothing is requested: every fact is in coverage and the scan ends `complete`.
import type { Logger } from "pino";
import { listRecordMints, upsertDeadRecords, type AnyDb } from "@/adapters/db";
import { isMarketError, type MarketData } from "@/core/market/port";
import type { PoolInfo, TokenPrice } from "@/core/market/types";
import { isReferenceMint } from "@/core/pricing/reference-assets";
import { POOL_TRADES_FLOOR_MS } from "@/core/pricing/same-block";
import {
  buildDeadMarketRecord,
  LAUNCHPAD_DEXES,
  lastTradedPool,
  lastTradeWindow,
  notRequested,
  requestFailed,
  type Fetched,
  type RecordFacts,
} from "@/core/records/build";
import { isDead, knownTrades } from "@/core/records/is-dead";
import type { DeadMarketRecord } from "@/core/records/types";

export const RECORD_CONCURRENCY = 4;
/** `tokens/multi` addresses per request (CoinGecko's limit). */
const MULTI_BATCH = 50;
export const RECORD_BUDGET_MS = 240_000;
/** `pool()` lookups per mint (a pump.fun token has one bonding curve). */
export const MAX_LAUNCHPAD_LOOKUPS = 3;
/** Day candles per series: one call reaches back 1,000 days from the last trade. */
export const SERIES_DAYS = 1000;

export interface RecordDeps {
  db: AnyDb;
  /** Null when CoinGecko is not configured: every record then lists its facts in `record_coverage`. */
  market: MarketData | null;
  log: Logger;
  now?: () => Date;
  concurrency?: number;
  budgetMs?: number;
}

export interface RecordingResult {
  mints: number;
  dead: number;
  /** CoinGecko requests of this step that failed; any → the scan ends `partial`. */
  failedRequests: number;
  status: "complete" | "partial";
}

interface Attempt {
  <T>(what: string, mint: string, call: () => Promise<T>): Promise<Fetched<T>>;
  failures: () => number;
}

function attempter(market: MarketData | null, log: Logger): Attempt {
  let failures = 0;
  const attempt = async <T>(what: string, mint: string, call: () => Promise<T>): Promise<Fetched<T>> => {
    if (!market) return notRequested;
    try {
      return { ok: true, value: await call() };
    } catch (error) {
      if (!isMarketError(error)) throw error;
      failures += 1;
      log.warn({ what, mint, code: error.code, httpStatus: error.httpStatus }, "record fact request failed; marked in record_coverage");
      return requestFailed;
    }
  };
  return Object.assign(attempt, { failures: () => failures });
}

/** `tokens/multi` per batch of 50 (one request each), so one failed batch costs only its own mints. */
async function tokenData(market: MarketData | null, attempt: Attempt, mints: readonly string[]): Promise<Map<string, Fetched<TokenPrice>>> {
  const out = new Map<string, Fetched<TokenPrice>>();
  for (let i = 0; i < mints.length; i += MULTI_BATCH) {
    const batch = mints.slice(i, i + MULTI_BATCH);
    const got = await attempt("tokens_multi", batch.join(","), () => market!.tokensMulti(batch));
    for (const m of batch) {
      const row = got.ok ? got.value.find((t) => t.mint === m) : undefined;
      out.set(m, row ? { ok: true, value: row } : got.ok ? notRequested : got);
    }
  }
  return out;
}

async function gatherFacts(market: MarketData | null, attempt: Attempt, mint: string, token: Fetched<TokenPrice>, at: Date): Promise<RecordFacts> {
  const m = market!;
  const [pools, info] = await Promise.all([
    attempt("token_pools", mint, () => m.tokenPools(mint, { includeInactive: true })),
    attempt("token_info", mint, () => m.tokenInfo(mint)),
  ]);
  const launchpads = new Map<string, Fetched<PoolInfo>>();
  let candles: RecordFacts["candles"] = pools.ok ? notRequested : requestFailed;
  let lastTrades: RecordFacts["lastTrades"] = pools.ok ? notRequested : requestFailed;
  if (pools.ok) {
    // Only the token's own bonding curve (it is the base token); a curve that merely quotes it is another token's.
    for (const p of pools.value.filter((q) => LAUNCHPAD_DEXES.has(q.dex) && q.baseToken === mint).slice(0, MAX_LAUNCHPAD_LOOKUPS)) {
      launchpads.set(p.address, await attempt("pool", mint, () => m.pool(p.address)));
    }
    const last = lastTradedPool(pools.value);
    if (last?.lastTradeAt) {
      const lastAt = last.lastTradeAt;
      // token=<mint>: the candles price this token whichever side of the pool it is (M3-09); same one call.
      candles = await attempt("pool_ohlcv_day", mint, () => m.poolOhlcv(last.address, "day", 1, lastAt, SERIES_DAYS, mint));
      if (lastAt.getTime() >= POOL_TRADES_FLOOR_MS) {
        const w = lastTradeWindow(lastAt);
        const got = await attempt("pool_trades_range", mint, () => m.poolTradesRange(last.address, w.from, w.to));
        lastTrades = got.ok ? { ok: true, value: got.value.trades } : got;
      }
    }
  }
  return { at, token, pools, launchpads, candles, lastTrades, info };
}

/** Mints `tokens/multi` alone shows dead: only these get the per-mint requests (pools, info, candles, trades). */
function deadByToken(mints: readonly string[], tokens: Map<string, Fetched<TokenPrice>>, at: Date): Set<string> {
  return new Set(
    mints.filter((m) => {
      const t = tokens.get(m);
      return Boolean(t?.ok && isDead({ trades: knownTrades(m, t.value.lastTradeAt, []), totalReserveUsd: t.value.totalReserveUsd }, at));
    }),
  );
}

const tokenOnly = (at: Date, token: Fetched<TokenPrice>): RecordFacts => ({
  at, token, pools: notRequested, launchpads: new Map(), candles: notRequested, lastTrades: notRequested, info: notRequested,
});

export async function runRecording(deps: RecordDeps, scanId: string): Promise<RecordingResult> {
  const at = (deps.now ?? (() => new Date()))();
  const deadline = Date.now() + (deps.budgetMs ?? RECORD_BUDGET_MS);
  const mints = (await listRecordMints(deps.db, scanId)).filter((m) => !isReferenceMint(m));
  const attempt = attempter(deps.market, deps.log);
  const tokens = mints.length > 0 ? await tokenData(deps.market, attempt, mints) : new Map<string, Fetched<TokenPrice>>();
  const dead = deadByToken(mints, tokens, at);
  // Not dead (or no token data): the record states the tokens/multi facts only, the rest is coverage.
  const records: DeadMarketRecord[] = mints.filter((m) => !dead.has(m)).map((m) => buildDeadMarketRecord(m, tokenOnly(at, tokens.get(m) ?? notRequested)));
  const queue = [...dead];
  let timedOut = 0;
  const worker = async (): Promise<void> => {
    for (let mint = queue.shift(); mint !== undefined; mint = queue.shift()) {
      const token = tokens.get(mint)!;
      if (!deps.market || Date.now() > deadline) {
        timedOut += 1;
        records.push(buildDeadMarketRecord(mint, tokenOnly(at, token)));
      } else records.push(buildDeadMarketRecord(mint, await gatherFacts(deps.market, attempt, mint, token, at)));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(deps.concurrency ?? RECORD_CONCURRENCY, queue.length)) }, worker));
  records.sort((a, b) => (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0));
  await upsertDeadRecords(deps.db, scanId, records);
  const failedRequests = attempt.failures() + timedOut;
  const deadCount = records.filter((r) => r.deadRule !== null).length;
  return { mints: records.length, dead: deadCount, failedRequests, status: failedRequests > 0 ? "partial" : "complete" };
}
