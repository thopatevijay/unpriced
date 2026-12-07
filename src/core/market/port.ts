// The MarketData port (ADR 0001, ADR 0006): the only way src/core and the pricing steps reach market
// data. Pure: domain types in, domain types out. The CoinGecko adapter (src/adapters/coingecko)
// implements it; everything it returns was validated before it got here.
import type { ReceiptDraft } from "./receipt";
import type {
  CachedTradePrice,
  KeyUsage,
  MarketChart,
  OhlcvTimeframe,
  PoolInfo,
  PoolTrade,
  SourcedCandle,
  TokenInfo,
  TokenPool,
  TokenPrice,
  TradePages,
  WalletTrade,
} from "./types";

/** CoinGecko's wallet and trades/range endpoints take windows of at most 30 days. */
export const MAX_TRADE_WINDOW_MS = 30 * 86_400_000;

export interface MarketData {
  /** Every page of the wallet's trades in [from, to] (≤ 30 days), optionally for one token mint. */
  walletTrades(wallet: string, token: string | null, from: Date, to: Date): Promise<TradePages<WalletTrade>>;
  /** Every page of a pool's trades in [from, to] (≤ 30 days). No data exists before 2026-05-01. */
  poolTradesRange(pool: string, from: Date, to: Date): Promise<TradePages<PoolTrade>>;
  /** The token's top pools (first page, 20), with `last_trade_timestamp` per pool. */
  tokenPools(mint: string, options: { includeInactive: boolean }): Promise<TokenPool[]>;
  /** Up to `limit` (≤ 1000) candles ending with the one that contains `beforeTs`, newest first. */
  /** `token`: which side the candles price (`base`, `quote` or a token address; default `base`, M3-09). */
  poolOhlcv(pool: string, timeframe: OhlcvTimeframe, aggregate: number, beforeTs: Date, limit: number, token?: string): Promise<SourcedCandle[]>;
  /** Current USD prices with `last_trade_timestamp` and `total_reserve_in_usd`, inactive sources included. */
  tokenPrices(mints: readonly string[]): Promise<TokenPrice[]>;
  /** Token data (`tokens/multi`, ≤ 50 per call, inactive sources included): last trade time and total reserve. */
  tokensMulti(mints: readonly string[]): Promise<TokenPrice[]>;
  pool(address: string): Promise<PoolInfo>;
  tokenInfo(mint: string): Promise<TokenInfo>;
  marketChartRange(coinId: string, vsCurrency: string, from: Date, to: Date, interval: "hourly" | "daily"): Promise<MarketChart>;
  keyUsage(): Promise<KeyUsage>;
  /** Cached trade prices by signature (0 calls). Only immutable entries are ever cached. */
  cachedTradePrices(signatures: readonly string[]): Promise<Map<string, CachedTradePrice>>;
}

// Errors cross the Workflow VM boundary, where `instanceof` fails: match on `code` (see isMarketError).
export type MarketErrorCode =
  | "schema_mismatch"
  | "budget_exceeded"
  | "circuit_open"
  | "http"
  | "timeout"
  | "network"
  | "invalid_request";

export class MarketError extends Error {
  override name = "MarketError";
  constructor(
    readonly code: MarketErrorCode,
    message: string,
    readonly httpStatus: number | null = null,
    /** CoinGecko's `status.error_code` (e.g. 10005 plan-restricted), when the body had one. */
    readonly vendorCode: number | null = null,
  ) {
    super(message);
  }
}

/** A response failed zod validation. Carries the receipt draft (no key, no body) and the failing paths. */
export class SchemaMismatch extends MarketError {
  override name = "SchemaMismatch";
  constructor(
    readonly receipt: ReceiptDraft,
    readonly issues: readonly string[],
  ) {
    super("schema_mismatch", `CoinGecko response for ${receipt.endpoint} failed validation at ${issues.slice(0, 5).join(", ")}`);
  }
}

/** The scan has spent its CoinGecko call cap. Callers mark the remaining legs needs_review "budget". */
export class BudgetExceeded extends MarketError {
  override name = "BudgetExceeded";
  constructor(
    readonly scanId: string,
    readonly cap: number,
  ) {
    super("budget_exceeded", `scan ${scanId} reached its CoinGecko call cap (${cap})`);
  }
}

/** The circuit breaker is open: no network attempt was made. Park the scan as waiting_for_data. */
export class CircuitOpen extends MarketError {
  override name = "CircuitOpen";
  constructor(readonly retryAt: Date) {
    super("circuit_open", `CoinGecko circuit open until ${retryAt.toISOString()}`);
  }
}

/** True when `error` is a MarketError (optionally of `code`), across realms. */
export function isMarketError(error: unknown, code?: MarketErrorCode): error is MarketError {
  if (typeof error !== "object" || error === null) return false;
  const c = (error as { code?: unknown }).code;
  const name = (error as { name?: unknown }).name;
  const known = typeof name === "string" && ["MarketError", "SchemaMismatch", "BudgetExceeded", "CircuitOpen"].includes(name);
  return known && typeof c === "string" && (code === undefined || c === code);
}
