// zod schemas for CoinGecko responses (M2-02; moved from the M0-04 fixtures, shapes observed live on
// 2026-12-05 and 2026-12-06, docs/evidence/coingecko-live.md). Every body is parsed here before any
// value reaches src/core. Amounts and prices are decimal strings: never parsed to float here. Objects
// are non-strict: an added field is fine, a missing or retyped one is a SchemaMismatch.
import { z } from "zod";

const decimal = z.string().regex(/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/);
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
/** `last_trade_timestamp` is a string of unix seconds on every endpoint observed ("0" = never); accept an int too. */
export const unixSeconds = z.union([z.string().regex(/^\d+$/), z.number().int()]).transform(Number);

export const errorEnvelope = z.union([
  z.object({ status: z.object({ error_code: z.number().int(), error_message: z.string(), timestamp: z.string().optional() }) }),
  z.object({ error: z.string() }),
]);

export const keyResponse = z.object({
  plan: z.string(),
  rate_limit_request_per_minute: z.number().int(),
  monthly_call_credit: z.number().int(),
  current_total_monthly_calls: z.number().int(),
  current_remaining_monthly_calls: z.number().int(),
  api_key_rate_limit_request_per_minute: z.number().int(),
  api_key_monthly_call_credit: z.number().int(),
  api_key_current_total_monthly_calls: z.number().int(),
});

const cursorMeta = z.object({ next_cursor: z.string().nullable() });

export const poolTradeAttributes = z.object({
  block_number: z.number().int(),
  block_timestamp: iso,
  tx_hash: z.string(),
  tx_from_address: z.string(),
  kind: z.enum(["buy", "sell"]),
  from_token_address: z.string(),
  to_token_address: z.string(),
  from_token_amount: decimal,
  to_token_amount: decimal,
  price_from_in_usd: decimal,
  price_to_in_usd: decimal,
  price_from_in_currency_token: decimal,
  price_to_in_currency_token: decimal,
  volume_in_usd: decimal,
  is_anomalous: z.boolean(),
});
export const walletTradeAttributes = poolTradeAttributes.extend({ pool_address: z.string(), pool_dex: z.string() });

export const walletTradesResponse = z.object({
  data: z.array(z.object({ id: z.string(), type: z.literal("trade"), attributes: walletTradeAttributes })),
  meta: cursorMeta,
});
export const poolTradesRangeResponse = z.object({
  data: z.array(z.object({ id: z.string(), type: z.literal("trade"), attributes: poolTradeAttributes })),
  meta: cursorMeta,
});

export const walletTransfersResponse = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      type: z.literal("transfer"),
      attributes: z.object({
        block_number: z.number().int(),
        tx_hash: z.string(),
        direction: z.enum(["in", "out"]),
        token_address: z.string(),
        amount_raw: z.string().regex(/^\d+$/),
        amount: decimal.nullable(),
        block_timestamp: iso,
        from_address: z.string(),
        to_address: z.string(),
        name: z.string().nullable(),
        symbol: z.string().nullable(),
        decimals: z.number().int().nullable(),
      }),
    }),
  ),
  meta: cursorMeta,
});

export const walletPnlResponse = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("wallet_pnl"),
    attributes: z.object({
      wallet_address: z.string(),
      total_realized_pnl_usd: decimal,
      total_unrealized_pnl_usd: decimal.nullable(),
      total_tokens: z.number().int(),
      token_stats: z.array(
        z.object({
          address: z.string(),
          total_buy_count: z.number().int(),
          total_sell_count: z.number().int(),
          total_buy_usd: decimal,
          total_sell_usd: decimal,
        }),
      ),
    }),
  }),
});

const candle = z.tuple([z.number().int(), z.number(), z.number(), z.number(), z.number(), z.number()]);
const ohlcvToken = z.object({
  name: z.string().nullable(),
  symbol: z.string().nullable(),
  coingecko_coin_id: z.string().nullable(),
  address: z.string(),
});
export const ohlcvResponse = z.object({
  data: z.object({ id: z.string(), type: z.string(), attributes: z.object({ ohlcv_list: z.array(candle) }) }),
  meta: z.object({ base: ohlcvToken, quote: ohlcvToken }).optional(),
});

export const simpleTokenPriceResponse = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("simple_token_price"),
    attributes: z.object({
      token_prices: z.record(z.string(), decimal.nullable()),
      total_reserve_in_usd: z.record(z.string(), decimal.nullable()).optional(),
      last_trade_timestamp: z.record(z.string(), unixSeconds.nullable()).optional(),
    }),
  }),
});

export const tokenResponse = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("token"),
    attributes: z.object({
      address: z.string(),
      decimals: z.number().int().nullable(),
      price_usd: decimal.nullable(),
      total_reserve_in_usd: decimal.nullable(),
      last_trade_timestamp: unixSeconds.nullable().optional(),
    }),
  }),
});

/** `tokens/multi/{addresses}` (M3-01): the token data of each address CoinGecko knows (unknown ones are left out). */
export const tokensMultiResponse = z.object({ data: z.array(tokenResponse.shape.data) });

const relationId = z.object({ data: z.object({ id: z.string() }) });

export const tokenPoolsResponse = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      type: z.literal("pool"),
      attributes: z.object({
        address: z.string(),
        pool_created_at: iso,
        reserve_in_usd: decimal.nullable(),
        /** Sent only with `include_inactive_source=true` (BL-01 7462162183): optional, so active-only calls parse. */
        last_trade_timestamp: unixSeconds.optional(),
      }),
      relationships: z.object({ dex: relationId, base_token: relationId.optional(), quote_token: relationId.optional() }),
    }),
  ),
});

export const poolResponse = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("pool"),
    attributes: z.object({
      address: z.string(),
      name: z.string().nullable(),
      pool_created_at: iso.nullable(),
      reserve_in_usd: decimal.nullable(),
      base_token_price_usd: decimal.nullable(),
      quote_token_price_usd: decimal.nullable(),
      /** Bonding-curve (launchpad) pools only, e.g. pump-fun: graduation state and the pool it migrated to. */
      launchpad_details: z
        .object({
          completed: z.boolean().nullable().optional(),
          completed_at: iso.nullable().optional(),
          migrated_destination_pool_address: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    }),
    relationships: z.object({ dex: relationId, base_token: relationId, quote_token: relationId }),
  }),
});

export const tokenInfoResponse = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("token"),
    attributes: z.object({
      address: z.string(),
      name: z.string().nullable(),
      symbol: z.string().nullable(),
      decimals: z.number().int().nullable(),
      coingecko_coin_id: z.string().nullable(),
      mint_authority: z.string().nullable(),
      freeze_authority: z.string().nullable(),
      is_honeypot: z.union([z.string(), z.boolean()]).nullable(),
      holders: z
        .object({
          count: z.number().int().nullable(),
          distribution_percentage: z.object({ top_10: decimal.nullable() }).nullable(),
        })
        .nullable()
        .optional(),
    }),
  }),
});

const point = z.tuple([z.number().int(), z.number()]);
export const marketChartRangeResponse = z.object({
  prices: z.array(point),
  market_caps: z.array(point),
  total_volumes: z.array(point),
});
