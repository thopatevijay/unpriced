// Scan domain types (architecture §2). Pure: the database schema maps to these, never the reverse.

export const SCAN_STATUSES = [
  "queued",
  "reading",
  "pricing",
  "recording",
  "complete",
  "waiting_for_data",
  "failed",
  // M3-01: every step ran, but some CoinGecko request of the recording step failed (the records name the gaps).
  "partial",
] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const HISTORY_COVERAGES = ["complete", "pre_2022_gap", "truncated"] as const;
export type HistoryCoverage = (typeof HISTORY_COVERAGES)[number];

/** Where a scan's pricing stands (M2-06): gathering evidence, writing assignments, finished. */
export const PRICE_PHASES = ["fetch", "assign", "done"] as const;
export type PricePhase = (typeof PRICE_PHASES)[number];

/**
 * A request window CoinGecko answered with no data (M2-06): "CoinGecko has no record before X" for this
 * source. `noRecordBefore` is the earliest time the same source did return data in this scan, or null when
 * it returned none for any time the scan asked about.
 */
export interface CoverageFact {
  /** e.g. `wallet trades`, `pool <address> minute candles`, `pool <address> trades`. */
  source: string;
  noRecordBefore: string | null;
}

/**
 * `scans.pricing_coverage` (M2-06), written when pricing finishes: counts by tier and by needs_review reason,
 * spam events excluded, and the coverage facts. Empty (`{}`) until then.
 */
export interface PricingCoverage {
  legsTotal?: number;
  priced?: Partial<Record<string, number>>;
  needsReview?: Partial<Record<string, number>>;
  /** Spam events kept but not priced (their legs are needs_review `spam_excluded`). */
  spamExcluded?: number;
  facts?: CoverageFact[];
}

export interface ScanCounters {
  txTotal: number;
  txRead: number;
  legsPriced: number;
  cgCalls: number;
  /** M4-05: CoinGecko answers served from the normalised caches at 0 calls (OHLCV windows, trade prices). */
  cgCacheHits: number;
  heliusCredits: number;
  stepCount: number;
}

export interface Scan {
  /** Unguessable (M1-02 generates it; M4-04 requires ≥ 128 bits of randomness). */
  id: string;
  wallet: string;
  status: ScanStatus;
  /** Null until the history read has finished. */
  historyCoverage: HistoryCoverage | null;
  /** Why coverage is not `complete` (e.g. the truncation reason). */
  historyCoverageReason: string | null;
  pricingCoverage: PricingCoverage;
  counters: ScanCounters;
  /** Server-derived (M1-02). Null once released, so a new scan can take the key. */
  dedupeKey: string | null;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  errorCode: string | null;
  /** M4-08: ms from `createdAt` to the last state change (final once the scan is finished). Null before M4-08. */
  durationMs: number | null;
  /** M4-08: when the current spell of `waiting_for_data` parks began; null when the scan is not waiting. */
  waitingSince: Date | null;
}
