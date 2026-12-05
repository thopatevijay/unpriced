// Pricing domain types (architecture §2, ADR 0005). Prices are USD decimal strings, never floats.

/** Evidence tiers, strongest first. */
export const PRICE_TIERS = [
  "own_fill",
  "own_fill_candle_ref",
  "implied_fill",
  "same_block",
  "candle",
  "inactive_source",
  "needs_review",
] as const;
export type PriceTier = (typeof PRICE_TIERS)[number];

/** Reasons a leg is left as `needs_review`. Stored as text, so a new reason needs no migration. */
export const NEEDS_REVIEW_REASONS = [
  "multi_asset",
  "scaled_token",
  "budget",
  "no_market",
  "history_gap",
] as const;
export type NeedsReviewReason = (typeof NEEDS_REVIEW_REASONS)[number];

/**
 * One per leg. Every tier except `needs_review` carries a receipt and a price; `needs_review`
 * carries a reason. The database enforces the same rule with CHECK constraints.
 */
export type PriceAssignment =
  | {
      tier: Exclude<PriceTier, "needs_review">;
      /** USD per whole token, as a decimal string. */
      usdUnitPrice: string;
      receiptId: number;
      reason: null;
    }
  | {
      tier: "needs_review";
      usdUnitPrice: null;
      receiptId: number | null;
      reason: NeedsReviewReason;
    };
