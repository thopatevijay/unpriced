// Market domain types (architecture §2, ADR 0006). A receipt proves where a number came from.
// It holds the request path and parameters, never the API key, and a hash, never the raw body.

export interface PublicLink {
  label: string;
  url: string;
}

export interface Receipt {
  id: number;
  /** Request path, e.g. `/onchain/networks/solana/pools/{pool}/ohlcv/minute`. No host, no key. */
  endpoint: string;
  /** Request parameters (query and path values). Never contains a key. */
  params: Record<string, unknown>;
  fetchedAt: Date;
  /** Lowercase hex sha256 of the response body. */
  responseSha256: string;
  pool: string | null;
  dex: string | null;
  block: number | null;
  candleTs: Date | null;
  /** Decimal string. */
  liquidityUsd: string | null;
  publicLinks: PublicLink[];
}

/** USD → fiat at an hour. Fiat is applied when results are read; prices are stored in USD. */
export interface FxHourly {
  /** Lowercase CoinGecko `vs_currency`, e.g. `inr`. */
  fiat: string;
  hour: Date;
  /** Decimal string. */
  usdToFiat: string;
  sourcePath: string;
  sourceParams: Record<string, unknown>;
}

/** A normalised pool candle; o/h/l/c/v are decimal strings. */
export interface Candle {
  pool: string;
  /** CoinGecko timeframe plus aggregate, e.g. `minute:1`, `hour:1`, `day:1`. */
  timeframe: string;
  ts: Date;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  /** The OHLCV request's `token` side (`base`, `quote` or a token address, M3-09); absent means `base`. */
  token?: string;
}

// ---- MarketData port domain types (M2-02). Every value that can price a leg carries the id of the
// receipt for the response it came from; decimals stay strings.

export const MARKET_NETWORK = "solana";

export const OHLCV_TIMEFRAMES = ["second", "minute", "hour", "day"] as const;
export type OhlcvTimeframe = (typeof OHLCV_TIMEFRAMES)[number];

/** The `aggregate` values CoinGecko accepts per timeframe (kickoff notes §3). */
export const OHLCV_AGGREGATES: Readonly<Record<OhlcvTimeframe, readonly number[]>> = {
  second: [1, 15, 30],
  minute: [1, 5, 15],
  hour: [1, 4, 12],
  day: [1],
};

const TIMEFRAME_SECONDS: Readonly<Record<OhlcvTimeframe, number>> = { second: 1, minute: 60, hour: 3_600, day: 86_400 };

/** Seconds covered by one candle. */
export function candleSeconds(timeframe: OhlcvTimeframe, aggregate: number): number {
  return TIMEFRAME_SECONDS[timeframe] * aggregate;
}

/** A trade as CoinGecko reports it. Token amounts are decimal-adjusted strings, prices USD strings. */
export interface MarketTrade {
  /** CoinGecko trade id `{network}_{block}_{tx}_{logIndex}_{unixTs}`. */
  id: string;
  txSignature: string;
  /** Solana slot. */
  block: number;
  blockTime: Date;
  txFrom: string;
  kind: "buy" | "sell";
  fromToken: string;
  toToken: string;
  fromAmount: string;
  toAmount: string;
  fromPriceUsd: string;
  toPriceUsd: string;
  volumeUsd: string;
  anomalous: boolean;
  receiptId: number;
}

/** A wallet trade: one row per pool hop (a multi-hop route repeats the signature). */
export interface WalletTrade extends MarketTrade {
  pool: string;
  dex: string;
}

export interface PoolTrade extends MarketTrade {
  pool: string;
}

/** The trades of one paged request, and the receipt of every page read (empty pages included). */
export interface TradePages<T extends MarketTrade> {
  trades: T[];
  receiptIds: number[];
}

export interface TokenPool {
  address: string;
  dex: string;
  createdAt: Date;
  reserveUsd: string | null;
  /** Null when the pool never traded (`"0"`), or when the request had no `include_inactive_source`. */
  lastTradeAt: Date | null;
  /** The pool's base and quote mints; pool OHLCV prices the base token. Null when not reported. */
  baseToken: string | null;
  quoteToken: string | null;
  receiptId: number;
}

/** A bonding-curve (launchpad) pool's graduation: when it completed and the pool it migrated to. */
export interface LaunchpadDetails {
  completed: boolean | null;
  completedAt: Date | null;
  migratedTo: string | null;
}

export interface SourcedCandle extends Candle {
  receiptId: number;
}

export interface TokenPrice {
  mint: string;
  usd: string | null;
  totalReserveUsd: string | null;
  lastTradeAt: Date | null;
  receiptId: number;
}

export interface PoolInfo {
  address: string;
  name: string | null;
  dex: string;
  baseToken: string;
  quoteToken: string;
  createdAt: Date | null;
  reserveUsd: string | null;
  baseTokenPriceUsd: string | null;
  quoteTokenPriceUsd: string | null;
  /** Null for a pool that is not a launchpad bonding curve. */
  launchpad: LaunchpadDetails | null;
  receiptId: number;
}

/**
 * Token info. `name` and `symbol` are attacker-controlled metadata: identify a token by `mint` and
 * sanitise before display.
 */
export interface TokenInfo {
  mint: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  coingeckoCoinId: string | null;
  /** `"yes"` / `"no"` as CoinGecko reports it. */
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** `"true"` / `"false"` / `"unknown"`. */
  isHoneypot: string | null;
  holdersCount: number | null;
  /** Percent held by the top 10 holders, decimal string. */
  top10HolderPercent: string | null;
  receiptId: number;
}

export interface PricePoint {
  ts: Date;
  value: string;
}

export interface MarketChart {
  coinId: string;
  vsCurrency: string;
  prices: PricePoint[];
  receiptId: number;
}

/** `GET /key`: plan usage. No receipt: it prices nothing. */
export interface KeyUsage {
  plan: string;
  rateLimitPerMinute: number;
  monthlyCredit: number;
  usedThisMonth: number;
  remainingThisMonth: number;
  keyUsedThisMonth: number;
}

/** A trade price kept in `trade_price_cache` (single-hop trades, older than 3 days at fetch). */
export interface CachedTradePrice {
  txSignature: string;
  pool: string;
  block: number;
  fromToken: string;
  toToken: string;
  fromTokenUsd: string | null;
  toTokenUsd: string | null;
  receiptId: number | null;
}
