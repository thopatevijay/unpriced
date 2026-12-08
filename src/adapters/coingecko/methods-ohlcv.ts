// Pool OHLCV with the normalised cache: an identical request whose data was older than 3 days when it
// was fetched is answered from `ohlc_cache` with 0 calls, and returns the original receipt.
import { MarketError } from "@/core/market/port";
import { MARKET_NETWORK as N, OHLCV_AGGREGATES, candleSeconds, type OhlcvTimeframe, type SourcedCandle } from "@/core/market/types";
import { readOhlcWindow, writeOhlcWindow, type OhlcWindowKey } from "./cache";
import type { MethodContext } from "./client";
import { toCandles } from "./mappers";
import { ohlcvResponse } from "./schemas";

export const MAX_OHLCV_LIMIT = 1000;

export interface OhlcvRequest {
  pool: string;
  timeframe: OhlcvTimeframe;
  aggregate: number;
  beforeTs: Date;
  limit: number;
  /** CoinGecko's `token` param (`base`, `quote` or a token address): which side the candles price. Default `base`. */
  token?: string;
}

/** The side a request without `token` prices (CoinGecko's default). */
export const DEFAULT_OHLCV_TOKEN = "base";

function windowKey(r: OhlcvRequest): OhlcWindowKey {
  if (!OHLCV_AGGREGATES[r.timeframe]?.includes(r.aggregate)) {
    throw new MarketError("invalid_request", `ohlcv: aggregate ${r.aggregate} is not allowed for ${r.timeframe}`);
  }
  if (!Number.isInteger(r.limit) || r.limit < 1 || r.limit > MAX_OHLCV_LIMIT) {
    throw new MarketError("invalid_request", `ohlcv: limit must be 1..${MAX_OHLCV_LIMIT}`);
  }
  // Whole seconds: the API takes unix seconds, and the cache key must match what was asked.
  const beforeTs = new Date(Math.floor(r.beforeTs.getTime() / 1000) * 1000);
  const token = r.token ?? DEFAULT_OHLCV_TOKEN;
  return { pool: r.pool, timeframe: `${r.timeframe}:${r.aggregate}`, token, beforeTs, limit: r.limit, candleSeconds: candleSeconds(r.timeframe, r.aggregate) };
}

export async function poolOhlcvMethod(ctx: MethodContext, r: OhlcvRequest): Promise<SourcedCandle[]> {
  const key = windowKey(r);
  const cached = await readOhlcWindow(ctx.db, key);
  if (cached) {
    await ctx.cacheHits(1);
    return cached;
  }
  const before = key.beforeTs.getTime() / 1000;
  // `token` is sent only when asked for, so a base-side request stays byte-identical to the M2 requests (and fixtures).
  const q = { aggregate: String(r.aggregate), before_timestamp: before, limit: r.limit, ...(r.token ? { token: r.token } : {}) };
  const got = await ctx.fetchValid(
    {
      path: `/onchain/networks/${N}/pools/${r.pool}/ohlcv/${r.timeframe}`,
      params: q,
      send: (sdk, opts) => sdk.onchain.networks.pools.ohlcv.getTimeframe(r.timeframe, { network: N, pool_address: r.pool, ...q }, opts),
    },
    ohlcvResponse,
    (body) => {
      const newest = body.data.attributes.ohlcv_list[0];
      return { pool: r.pool, candleTs: newest ? new Date(newest[0] * 1000) : null };
    },
  );
  const candles = toCandles(got.data, r.pool, key.timeframe, got.receiptId).map((c) => (key.token === DEFAULT_OHLCV_TOKEN ? c : { ...c, token: key.token }));
  await writeOhlcWindow(ctx.db, key, candles, got.receiptId, got.fetchedAt);
  return candles;
}
