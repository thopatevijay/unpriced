// Validated CoinGecko bodies → domain types (src/core/market/types). Pure; no I/O.
import type { z } from "zod";
import { numberToDecimal } from "@/core/market/receipt";
import type {
  KeyUsage,
  MarketChart,
  PoolInfo,
  PoolTrade,
  SourcedCandle,
  TokenInfo,
  TokenPool,
  TokenPrice,
  WalletTrade,
} from "@/core/market/types";
import type * as s from "./schemas";

/** `solana_<address>` → `<address>` (relationship ids carry the network prefix). */
export function stripNetwork(id: string): string {
  const i = id.indexOf("_");
  return i >= 0 ? id.slice(i + 1) : id;
}

const unixDate = (seconds: number | null | undefined): Date | null => (seconds ? new Date(seconds * 1000) : null);

type PoolTradeRow = z.infer<typeof s.poolTradesRangeResponse>["data"][number];
type WalletTradeRow = z.infer<typeof s.walletTradesResponse>["data"][number];

function baseTrade(row: PoolTradeRow | WalletTradeRow, receiptId: number) {
  const a = row.attributes;
  return {
    id: row.id,
    txSignature: a.tx_hash,
    block: a.block_number,
    blockTime: new Date(a.block_timestamp),
    txFrom: a.tx_from_address,
    kind: a.kind,
    fromToken: a.from_token_address,
    toToken: a.to_token_address,
    fromAmount: a.from_token_amount,
    toAmount: a.to_token_amount,
    fromPriceUsd: a.price_from_in_usd,
    toPriceUsd: a.price_to_in_usd,
    volumeUsd: a.volume_in_usd,
    anomalous: a.is_anomalous,
    receiptId,
  };
}

export function toWalletTrade(row: WalletTradeRow, receiptId: number): WalletTrade {
  return { ...baseTrade(row, receiptId), pool: row.attributes.pool_address, dex: row.attributes.pool_dex };
}

export function toPoolTrade(row: PoolTradeRow, pool: string, receiptId: number): PoolTrade {
  return { ...baseTrade(row, receiptId), pool };
}

export function toTokenPools(body: z.infer<typeof s.tokenPoolsResponse>, receiptId: number): TokenPool[] {
  return body.data.map((p) => ({
    address: p.attributes.address,
    dex: p.relationships.dex.data.id,
    createdAt: new Date(p.attributes.pool_created_at),
    reserveUsd: p.attributes.reserve_in_usd,
    lastTradeAt: unixDate(p.attributes.last_trade_timestamp),
    baseToken: p.relationships.base_token ? stripNetwork(p.relationships.base_token.data.id) : null,
    quoteToken: p.relationships.quote_token ? stripNetwork(p.relationships.quote_token.data.id) : null,
    receiptId,
  }));
}

export function toCandles(body: z.infer<typeof s.ohlcvResponse>, pool: string, timeframe: string, receiptId: number): SourcedCandle[] {
  return body.data.attributes.ohlcv_list.map(([ts, o, h, l, c, v]) => ({
    pool,
    timeframe,
    ts: new Date(ts * 1000),
    open: numberToDecimal(o),
    high: numberToDecimal(h),
    low: numberToDecimal(l),
    close: numberToDecimal(c),
    volume: numberToDecimal(v),
    receiptId,
  }));
}

export function toTokenPrices(body: z.infer<typeof s.simpleTokenPriceResponse>, mints: readonly string[], receiptId: number): TokenPrice[] {
  const a = body.data.attributes;
  return mints.map((mint) => ({
    mint,
    usd: a.token_prices[mint] ?? null,
    totalReserveUsd: a.total_reserve_in_usd?.[mint] ?? null,
    lastTradeAt: unixDate(a.last_trade_timestamp?.[mint]),
    receiptId,
  }));
}

/** `tokens/multi` rows → one TokenPrice per asked mint (null fields for a mint CoinGecko did not return). */
export function toTokensMulti(body: z.infer<typeof s.tokensMultiResponse>, mints: readonly string[], receiptId: number): TokenPrice[] {
  const byMint = new Map(body.data.map((t) => [t.attributes.address, t.attributes]));
  return mints.map((mint) => {
    const a = byMint.get(mint);
    return { mint, usd: a?.price_usd ?? null, totalReserveUsd: a?.total_reserve_in_usd ?? null, lastTradeAt: unixDate(a?.last_trade_timestamp), receiptId };
  });
}

export function toPoolInfo(body: z.infer<typeof s.poolResponse>, receiptId: number): PoolInfo {
  const { attributes: a, relationships: r } = body.data;
  return {
    address: a.address,
    name: a.name,
    dex: r.dex.data.id,
    baseToken: stripNetwork(r.base_token.data.id),
    quoteToken: stripNetwork(r.quote_token.data.id),
    createdAt: a.pool_created_at ? new Date(a.pool_created_at) : null,
    reserveUsd: a.reserve_in_usd,
    baseTokenPriceUsd: a.base_token_price_usd,
    quoteTokenPriceUsd: a.quote_token_price_usd,
    launchpad: a.launchpad_details
      ? {
          completed: a.launchpad_details.completed ?? null,
          completedAt: a.launchpad_details.completed_at ? new Date(a.launchpad_details.completed_at) : null,
          migratedTo: a.launchpad_details.migrated_destination_pool_address ?? null,
        }
      : null,
    receiptId,
  };
}

export function toTokenInfo(body: z.infer<typeof s.tokenInfoResponse>, receiptId: number): TokenInfo {
  const a = body.data.attributes;
  return {
    mint: a.address,
    name: a.name,
    symbol: a.symbol,
    decimals: a.decimals,
    coingeckoCoinId: a.coingecko_coin_id,
    mintAuthority: a.mint_authority,
    freezeAuthority: a.freeze_authority,
    isHoneypot: a.is_honeypot === null ? null : String(a.is_honeypot),
    holdersCount: a.holders?.count ?? null,
    top10HolderPercent: a.holders?.distribution_percentage?.top_10 ?? null,
    receiptId,
  };
}

export function toMarketChart(body: z.infer<typeof s.marketChartRangeResponse>, coinId: string, vsCurrency: string, receiptId: number): MarketChart {
  return {
    coinId,
    vsCurrency,
    prices: body.prices.map(([ms, value]) => ({ ts: new Date(ms), value: numberToDecimal(value) })),
    receiptId,
  };
}

export function toKeyUsage(body: z.infer<typeof s.keyResponse>): KeyUsage {
  return {
    plan: body.plan,
    rateLimitPerMinute: body.rate_limit_request_per_minute,
    monthlyCredit: body.monthly_call_credit,
    usedThisMonth: body.current_total_monthly_calls,
    remainingThisMonth: body.current_remaining_monthly_calls,
    keyUsedThisMonth: body.api_key_current_total_monthly_calls,
  };
}
