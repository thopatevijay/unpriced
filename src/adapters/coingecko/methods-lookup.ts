// Single-call endpoints: token pools, simple token price, pool data, token info, market chart, /key.
import { MarketError } from "@/core/market/port";
import { MARKET_NETWORK as N, type KeyUsage, type MarketChart, type PoolInfo, type TokenInfo, type TokenPool, type TokenPrice } from "@/core/market/types";
import type { MethodContext } from "./client";
import { toKeyUsage, toMarketChart, toPoolInfo, toTokenInfo, toTokenPools, toTokenPrices, toTokensMulti } from "./mappers";
import { keyResponse, marketChartRangeResponse, poolResponse, simpleTokenPriceResponse, tokenInfoResponse, tokenPoolsResponse, tokensMultiResponse } from "./schemas";

/** Analyst allows up to 100 addresses per simple token_price call. */
export const TOKEN_PRICE_BATCH = 100;

export async function tokenPoolsMethod(ctx: MethodContext, mint: string, includeInactive: boolean): Promise<TokenPool[]> {
  const q: { include_inactive_source?: boolean } = includeInactive ? { include_inactive_source: true } : {};
  const got = await ctx.fetchValid(
    {
      path: `/onchain/networks/${N}/tokens/${mint}/pools`,
      params: includeInactive ? { include_inactive_source: true } : {},
      send: (sdk, opts) => sdk.onchain.networks.tokens.pools.get(mint, { network: N, ...q }, opts),
    },
    tokenPoolsResponse,
    () => ({ token: mint }),
  );
  return toTokenPools(got.data, got.receiptId);
}

export async function tokenPricesMethod(ctx: MethodContext, mints: readonly string[]): Promise<TokenPrice[]> {
  const unique = [...new Set(mints)];
  const out: TokenPrice[] = [];
  for (let i = 0; i < unique.length; i += TOKEN_PRICE_BATCH) {
    const batch = unique.slice(i, i + TOKEN_PRICE_BATCH);
    const addresses = batch.join(",");
    const q = { include_inactive_source: true, include_total_reserve_in_usd: true };
    const got = await ctx.fetchValid(
      {
        path: `/onchain/simple/networks/${N}/token_price/${addresses}`,
        params: q,
        send: (sdk, opts) => sdk.onchain.simple.networks.tokenPrice.getAddresses(addresses, { network: N, ...q }, opts),
      },
      simpleTokenPriceResponse,
      () => ({ token: batch.length === 1 ? batch[0] : null }),
    );
    out.push(...toTokenPrices(got.data, batch, got.receiptId));
  }
  return out;
}

/** `tokens/multi` takes up to 50 addresses per call (M3-01). */
export const TOKENS_MULTI_BATCH = 50;

/** Token data for many mints (`include_inactive_source`, so a dead token still has its last trade and reserve). */
export async function tokensMultiMethod(ctx: MethodContext, mints: readonly string[]): Promise<TokenPrice[]> {
  const unique = [...new Set(mints)];
  const out: TokenPrice[] = [];
  for (let i = 0; i < unique.length; i += TOKENS_MULTI_BATCH) {
    const batch = unique.slice(i, i + TOKENS_MULTI_BATCH);
    const addresses = batch.join(",");
    const q = { include_inactive_source: true };
    const got = await ctx.fetchValid(
      {
        path: `/onchain/networks/${N}/tokens/multi/${addresses}`,
        params: q,
        send: (sdk, opts) => sdk.onchain.networks.tokens.multi.getAddresses(addresses, { network: N, ...q }, opts),
      },
      tokensMultiResponse,
      () => ({ token: batch.length === 1 ? batch[0] : null }),
    );
    out.push(...toTokensMulti(got.data, batch, got.receiptId));
  }
  return out;
}

export async function poolMethod(ctx: MethodContext, address: string): Promise<PoolInfo> {
  const got = await ctx.fetchValid(
    {
      path: `/onchain/networks/${N}/pools/${address}`,
      params: {},
      send: (sdk, opts) => sdk.onchain.networks.pools.getAddress(address, { network: N }, opts),
    },
    poolResponse,
    (body) => ({ pool: address, dex: body.data.relationships.dex.data.id, liquidityUsd: body.data.attributes.reserve_in_usd }),
  );
  return toPoolInfo(got.data, got.receiptId);
}

export async function tokenInfoMethod(ctx: MethodContext, mint: string): Promise<TokenInfo> {
  const got = await ctx.fetchValid(
    {
      path: `/onchain/networks/${N}/tokens/${mint}/info`,
      params: {},
      send: (sdk, opts) => sdk.onchain.networks.tokens.info.get(mint, { network: N }, opts),
    },
    tokenInfoResponse,
    (body) => ({ token: mint, coinId: body.data.attributes.coingecko_coin_id }),
  );
  return toTokenInfo(got.data, got.receiptId);
}

export interface MarketChartRequest {
  coinId: string;
  vsCurrency: string;
  from: Date;
  to: Date;
  interval: "hourly" | "daily";
}

export async function marketChartMethod(ctx: MethodContext, r: MarketChartRequest): Promise<MarketChart> {
  if (!(r.to.getTime() > r.from.getTime())) throw new MarketError("invalid_request", "market chart: `from` must be before `to`");
  const vs = r.vsCurrency.toLowerCase();
  const q = { vs_currency: vs, from: String(Math.floor(r.from.getTime() / 1000)), to: String(Math.floor(r.to.getTime() / 1000)), interval: r.interval };
  const got = await ctx.fetchValid(
    {
      path: `/coins/${r.coinId}/market_chart/range`,
      params: q,
      send: (sdk, opts) => sdk.coins.marketChart.getRange(r.coinId, q, opts),
    },
    marketChartRangeResponse,
    () => ({ coinId: r.coinId }),
  );
  return toMarketChart(got.data, r.coinId, vs, got.receiptId);
}

export async function keyUsageMethod(ctx: MethodContext): Promise<KeyUsage> {
  const body = await ctx.fetchUnreceipted({ path: "/key", params: {}, send: (sdk, opts) => sdk.key.get(opts) }, keyResponse);
  return toKeyUsage(body);
}
