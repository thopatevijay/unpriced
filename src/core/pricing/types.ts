// Pricing domain types (architecture §2, ADR 0005). Prices are USD decimal strings, never floats.
import type { CachedTradePrice, LaunchpadDetails, MarketTrade, PoolTrade, SourcedCandle, TokenPool, TokenPrice } from "../market/types";
import type { DeadRule } from "../records/types";
import type { ScaledReceiptLine } from "./scaled";

/** Evidence tiers, strongest first. */
export const PRICE_TIERS = [
  "own_fill",
  "own_fill_candle_ref",
  "implied_fill",
  "stable_reference",
  "same_block",
  "candle",
  "inactive_source",
  "needs_review",
] as const;
export type PriceTier = (typeof PRICE_TIERS)[number];

/**
 * Reasons a leg is left as `needs_review` (M2-05: exhaustive; `reasons.ts` switches over it with a `never`
 * default, so adding one without handling it fails typecheck). Stored as text, so a new reason needs no
 * migration. `fx_gap` is not a reason: fiat is applied at read time (M2-03).
 */
export const NEEDS_REVIEW_REASONS = [
  "multi_asset",
  "scaled_token",
  "budget",
  "no_market",
  "history_gap",
  "spam_excluded",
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

/** A pool of a token (`tokenPools(mint, { includeInactive: true })`), with its `pool()` launchpad details when fetched. */
export interface PoolEvidence extends TokenPool {
  /** Graduation of a bonding-curve pool (pump-fun and other launchpads); null or absent for other pools. */
  launchpad?: LaunchpadDetails | null;
}

/** A slot range the ledger marks as incomplete history (inclusive). */
export interface HistoryGap {
  fromSlot: number;
  toSlot: number;
}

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
  // ---- M2-05 (same_block, candle, inactive_source, reasons)
  /** Pools by mint, inactive and bonding-curve pools included, for pool choice. */
  pools?: Readonly<Record<string, readonly PoolEvidence[]>>;
  /** Pool trades (`poolTradesRange`) around events, any pool: `same_block`. Matched by slot and time. */
  poolTrades?: readonly PoolTrade[];
  /** Candles of token pools (`second:1`, `minute:1`, `hour:1`; base token = the mint): `candle`. */
  poolCandles?: readonly SourcedCandle[];
  /** `tokenPrices` rows by mint (with `include_inactive_source`): `inactive_source` and the dead rule. */
  tokenPrices?: Readonly<Record<string, TokenPrice>>;
  /** CoinGecko's hourly coin price points of USDC/USDT (`market_chart/range`): `stable_reference` (ADR 0014). */
  coinPrices?: readonly CoinPricePoint[];
  /** Slot ranges the ledger marks as incomplete: an unpriced leg inside one is needs_review `history_gap`. */
  historyGaps?: readonly HistoryGap[];
  /** True when the scan's market-call budget ran out: an unpriced leg is needs_review `budget`. */
  budgetExhausted?: boolean;
}

/** What the number on a leg rests on: shown in the receipt (M2-07) and persisted by M2-06. */
export interface PriceReceipt {
  tier: Exclude<PriceTier, "needs_review">;
  /**
   * `trade`: a CoinGecko trade of this transaction; `cached_trade`: the same from trade_price_cache; `candle`: a
   * pool candle; `pool_trades`: other trades in the pool (same_block); `token_price`: CoinGecko's last price
   * of a token whose market ended (inactive_source); `coin_price`: CoinGecko's hourly price of the coin
   * (stable_reference, ADR 0014).
   */
  source: "trade" | "cached_trade" | "candle" | "pool_trades" | "token_price" | "coin_price";
  /** Every receipt behind the number; the first is the assignment's `receiptId`. */
  receiptIds: number[];
  /**
   * `token`/`reference` for own fill; `liquid` for the side of a swap priced first (by its own tier) and `derived`
   * for the side priced from it through the exact swap ratio (`implied_fill`).
   */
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
  /** `open`/`high`/`low` and `why` (why this timeframe) are set by the `candle` tier (M2-05). */
  candle: { pool: string; timeframe: string; ts: string; close: string; open?: string; high?: string; low?: string; why?: string } | null;
  bound: { relative: string; status: "placeholder" | "measured" } | null;
  /** Plain-language facts, e.g. `transfer fee withheld: 5105512627`. */
  notes: string[];
  /**
   * Token-2022 ScaledUiAmount leg (M2-09 `scaledLegPricing`): the multiplier and its source, the unscaled
   * amount the price applies to, the share count, and the exact USD value. Null for other legs.
   */
  scaled: (ScaledReceiptLine & { usdValue: string }) | null;
  /** The label M2-07 shows next to the tier, e.g. `last market price, 12 days before` or `no market`. */
  label?: string | null;
  /** `same_block`: the pool, the slot, how the trades were matched, the window searched and the trade ids. */
  sameBlock?: SameBlockReceipt | null;
  /** `candle` and `same_block` on token pools: the pool chosen, why, and every pool rejected with its reason. */
  poolChoice?: PoolChoiceReceipt | null;
  /** `inactive_source`: the market's last trade, how long before the event, and the dead rule when it held. */
  inactive?: InactiveReceipt | null;
  /** `implied_fill` (the derived leg only, M2-07 owner decision): which leg was priced first, by which tier, and the exact swap ratio. */
  implied?: ImpliedReceipt | null;
  /** `stable_reference`: the CoinGecko coin and the hourly point used. */
  coinPrice?: CoinPriceReceipt | null;
}

export interface ImpliedReceipt {
  /** The leg priced first (from its own source) and its mint. */
  pricedFirstLeg: number;
  pricedFirstMint: string;
  /** The tier that priced the first leg (absent on receipts stored before the M2-07 owner decision). */
  pricedFirstTier?: Exclude<PriceTier, "needs_review" | "implied_fill" | "inactive_source">;
  /** The other trade leg, whose price follows from the ratio. */
  otherLeg: number;
  otherMint: string;
  /** Exact other-leg whole tokens per priced-first whole token, as `"n/d"`. */
  ratio: string;
}

/** One hourly point of CoinGecko's coin price for a reference stablecoin (ADR 0014). */
export interface CoinPricePoint {
  mint: string;
  coinId: string;
  ts: Date;
  /** USD, decimal string as CoinGecko gave it. */
  usd: string;
  receiptId: number;
}

export interface CoinPriceReceipt {
  coinId: string;
  vsCurrency: "usd";
  interval: "hourly";
  /** ISO time of the point used (at or before the block time). */
  pointAt: string;
}

export interface SameBlockReceipt {
  pool: string;
  slot: number;
  /** `same_slot`: trades in the event's slot; `nearest_60s`: the nearest trades within 60 s (no same-slot trade). */
  match: "same_slot" | "nearest_60s";
  /** The window searched, ISO times. */
  window: { from: string; to: string };
  tradeIds: string[];
}

/**
 * Why a pool was chosen, as a code plus its values (M2-07). The UI maps every code to plain words, and an
 * unmapped code fails typecheck there. Never engine prose.
 */
export type PoolChoiceReason =
  | { code: "canonical_sol_usdc" }
  | { code: "bonding_curve"; graduatedAt: string | null }
  | { code: "migrated_pool"; bondingCurve: string; graduatedAt: string }
  | { code: "most_reserve"; reserveUsd: string | null }
  | { code: "traded_in_window" };

/** Why a pool was ruled out or skipped, as a code plus its values. */
export type PoolRejectReason =
  | { code: "created_after_event"; createdAt: string }
  | { code: "not_base_token" }
  | { code: "graduated_before_event"; graduatedAt: string }
  | { code: "no_candle_at_time" }
  | { code: "no_trade_in_slot" }
  | { code: "no_trade_within_60s" };

export interface PoolChoiceReceipt {
  chosen: string;
  reason: PoolChoiceReason;
  rejected: { pool: string; reason: PoolRejectReason }[];
}

export interface InactiveReceipt {
  /** ISO time of the token's last trade (CoinGecko `last_trade_timestamp`). */
  lastTradeAt: string;
  /** Whole days between the last trade and the event. */
  daysBefore: number;
  /** The last market price, kept as evidence even when the value is $0. */
  staleUsd: string;
  totalReserveUsd: string | null;
  /** The dead rule that held at the event time, or null. */
  deadRule: DeadRule | null;
}

/** One per leg of the event, in leg order. */
export interface LegPrice {
  n: number;
  assignment: PriceAssignment;
  /** Null exactly when the assignment is `needs_review`. */
  receipt: PriceReceipt | null;
}
