// Dead-market record types (architecture §2). Facts only: what CoinGecko reports about a token's market, never
// an outcome or advice. M3-01 builds the record; M1-01 defined the shape the `dead_records` table stores.
import type { LastTradePriceSource } from "./price";

export const DEAD_RULES = ["no_trade_30d", "reserve_below_100"] as const;
export type DeadRule = (typeof DEAD_RULES)[number];

/**
 * The facts a record states. Each one either has receipts (`factReceipts`) or is named in `recordCoverage`.
 */
export const RECORD_FACTS = [
  "last_trade_at",
  "last_trade_usd",
  "liquidity_series",
  "reserve_usd_now",
  "pool_status",
  "top_holder_share",
  "security_flags",
  "dead_rule",
  "last_trade_price_usd",
] as const;
export type RecordFact = (typeof RECORD_FACTS)[number];

export interface LiquidityPoint {
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  /**
   * Decimal strings. Pool OHLCV carries no reserve and CoinGecko has no reserve-history endpoint, so
   * `reserveUsd` is null on every point the recording step builds; `volumeUsd` is the day's traded volume.
   */
  reserveUsd: string | null;
  volumeUsd: string | null;
}

export interface PoolStatus {
  pool: string;
  status: "active" | "inactive" | "bonding_curve";
  /** Launchpad graduation (`launchpad_details.completed`); null for a pool that is not a bonding curve. */
  graduated: boolean | null;
  /** CoinGecko dex id, e.g. `pump-fun`, `raydium`. */
  dex?: string;
  /** Decimal string, the pool's reserve now. */
  reserveUsd?: string | null;
  /** ISO time of the pool's last trade, null when CoinGecko reports none. */
  lastTradeAt?: string | null;
}

export interface SecurityFlags {
  /** As CoinGecko reports it (`"yes"` / `"no"`), never scored. */
  mintAuthority: string | null;
  freezeAuthority: string | null;
  isHoneypot: boolean | null;
}

export interface DeadMarketRecord {
  mint: string;
  /** The last non-anomalous trade known. */
  lastTradeAt: Date | null;
  /** Decimal string: the USD volume of that trade. */
  lastTradeUsd: string | null;
  /** Decimal string: the token's USD unit price at that trade (M3-09); null when it is in `recordCoverage`. */
  lastTradePriceUsd: string | null;
  /** Where that price comes from; null with the price. */
  lastTradePriceSource: LastTradePriceSource | null;
  liquiditySeries: LiquidityPoint[];
  /** Decimal string: total reserve across all pools now. */
  reserveUsdNow: string | null;
  poolStatus: PoolStatus[];
  /** Top-10 holder share in percent, decimal string. */
  topHolderShare: string | null;
  securityFlags: SecurityFlags | null;
  /** Which rule fired, or null when the token is not dead (or the rule could not be evaluated). */
  deadRule: DeadRule | null;
  /**
   * Every fact the record does not state, by `RecordFact` name (e.g. `top_holder_share`): CoinGecko did not return it,
   * its request failed, or (for a token that is not dead) the recording step does not ask for it.
   */
  recordCoverage: RecordFact[];
  /** Receipts behind the facts (the union of `factReceipts`). */
  receiptIds: number[];
  /** The receipts behind each fact. A fact absent here is listed in `recordCoverage`. */
  factReceipts: Partial<Record<RecordFact, number[]>>;
}
