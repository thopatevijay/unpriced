// Pricing domain types (architecture §2, ADR 0005). Prices are USD decimal strings, never floats.
import type { CachedTradePrice, MarketTrade, SourcedCandle } from "../market/types";
import type { ScaledReceiptLine } from "./scaled";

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

// ---- Pricing engine I (M2-04): the evidence the engine is handed and what it returns per leg.

/** A CoinGecko trade for the transaction: a wallet trade (one row per hop) or a pool trade. */
export type TradeEvidence = MarketTrade & { pool?: string; dex?: string };

/** A token's liquidity as CoinGecko reports it (its top pool's `reserve_in_usd`). */
export interface LiquidityEvidence {
  pool: string;
  /** Decimal string. */
  reserveUsd: string;
  receiptId: number;
}

/**
 * Everything the engine may use, as a plain object built by M2-06 from the market adapter. Entries for
 * other signatures are ignored. Every field is optional: missing evidence moves a leg down the tier
 * chain, it never invents a price.
 */
export interface PricingEvidence {
  /** CoinGecko trades (`walletTrades` / `poolTradesRange`); matched to the event by signature. */
  trades?: readonly TradeEvidence[];
  /** `trade_price_cache` rows (single-hop, wallet-signed); matched by signature. */
  cachedTrades?: readonly CachedTradePrice[];
  /** Candles of the canonical SOL/USDC pool around the event (second and/or minute). */
  referenceCandles?: readonly SourcedCandle[];
  /** Candles of each token's own pool (base token = the mint), by mint, for `implied_fill`. */
  tokenCandles?: Readonly<Record<string, readonly SourcedCandle[]>>;
  /** Liquidity by mint, to pick the leg `implied_fill` prices first. */
  liquidity?: Readonly<Record<string, LiquidityEvidence>>;
}

/** What the number on a leg rests on: shown in the receipt (M2-07) and persisted by M2-06. */
export interface PriceReceipt {
  tier: Exclude<PriceTier, "needs_review">;
  /** `trade`: a CoinGecko trade of this transaction; `cached_trade`: the same from trade_price_cache; `candle`: a pool candle. */
  source: "trade" | "cached_trade" | "candle";
  /** Every receipt behind the number; the first is the assignment's `receiptId`. */
  receiptIds: number[];
  /** `token`/`reference` for own fill, `liquid`/`derived` for implied fill. */
  role: "token" | "reference" | "liquid" | "derived";
  /** The leg whose sourced USD this price comes from (itself when sourced directly). */
  pricedFrom: number;
  /** The sourced USD per whole token of the pricing leg's mint, exactly as the source gave it. */
  sourceMint: string;
  sourceUsd: string;
  /** Exact pricing-leg amount / this-leg amount, in whole tokens, as `"n/d"`; null when sourced directly. */
  ratio: string | null;
  /** This leg's USD unit price as an exact fraction `"n/d"` (the assignment's string is it rounded). */
  unitPriceExact: string;
  trade: { id: string | null; txSignature: string; pool: string; dex: string | null; block: number } | null;
  candle: { pool: string; timeframe: string; ts: string; close: string } | null;
  bound: { relative: string; status: "placeholder" | "measured" } | null;
  /** Plain-language facts, e.g. `transfer fee withheld: 5105512627`. */
  notes: string[];
  /**
   * Token-2022 ScaledUiAmount leg (M2-09 `scaledLegPricing`): the multiplier and its source, the unscaled
   * amount the price applies to, the share count, and the exact USD value. Null for other legs.
   */
  scaled: (ScaledReceiptLine & { usdValue: string }) | null;
}

/** One per leg of the event, in leg order. */
export interface LegPrice {
  n: number;
  assignment: PriceAssignment;
  /** Null exactly when the assignment is `needs_review`. */
  receipt: PriceReceipt | null;
}
