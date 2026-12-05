// Dead-market record types (architecture §2). Facts only: never a tax outcome or advice.
// M3-01 builds the record; M1-01 only defines the shape the `dead_records` table stores.

export const DEAD_RULES = ["no_trade_30d", "reserve_below_100"] as const;
export type DeadRule = (typeof DEAD_RULES)[number];

export interface LiquidityPoint {
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  /** Decimal strings. */
  reserveUsd: string | null;
  volumeUsd: string | null;
}

export interface PoolStatus {
  pool: string;
  status: "active" | "inactive" | "bonding_curve";
  graduated: boolean | null;
}

export interface SecurityFlags {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  isHoneypot: boolean | null;
}

export interface DeadMarketRecord {
  mint: string;
  lastTradeAt: Date | null;
  /** Decimal string. */
  lastTradeUsd: string | null;
  liquiditySeries: LiquidityPoint[];
  /** Decimal string. */
  reserveUsdNow: string | null;
  poolStatus: PoolStatus[];
  /** Top-10 holder share in percent, decimal string. */
  topHolderShare: string | null;
  securityFlags: SecurityFlags | null;
  /** Which rule fired, or null when the token is not dead. */
  deadRule: DeadRule | null;
  /** Every fact CoinGecko did not return, e.g. `holders`. */
  recordCoverage: string[];
  /** Receipts behind the facts. */
  receiptIds: number[];
}
