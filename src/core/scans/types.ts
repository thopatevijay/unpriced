// Scan domain types (architecture §2). Pure: the database schema maps to these, never the reverse.

export const SCAN_STATUSES = [
  "queued",
  "reading",
  "pricing",
  "recording",
  "complete",
  "waiting_for_data",
  "failed",
] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const HISTORY_COVERAGES = ["complete", "pre_2022_gap", "truncated"] as const;
export type HistoryCoverage = (typeof HISTORY_COVERAGES)[number];

/** Needs-review counts keyed by reason (see `NeedsReviewReason`). */
export type PricingCoverage = Partial<Record<string, number>>;

export interface ScanCounters {
  txTotal: number;
  txRead: number;
  legsPriced: number;
  cgCalls: number;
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
}
