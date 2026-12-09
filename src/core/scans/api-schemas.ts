// Request/response contracts for /api/scans, shared by the route handlers and the client (M1-05).
// One error shape everywhere: `{ code, message }`.
import { z } from "zod";
import { EVENT_KINDS, LEG_DIRECTIONS, LEG_ROLES } from "../ledger/types";
import { FIAT_CURRENCIES } from "../pricing/currencies";
import { NEEDS_REVIEW_REASONS, PRICE_TIERS } from "../pricing/types";
import { RECEIPT_LINK_KINDS } from "./receipt-links";

/** `PriceReceipt.source` values. */
export const RECEIPT_SOURCES = ["trade", "cached_trade", "candle", "pool_trades", "token_price", "coin_price"] as const;
import { HISTORY_COVERAGES, SCAN_STATUSES } from "./types";
import { isScanId } from "./ids";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_INDEX = new Map([...BASE58_ALPHABET].map((c, i) => [c, i]));

/** Decodes base58 (Bitcoin alphabet); null on any character outside it. */
export function base58Decode(text: string): Uint8Array | null {
  const bytes: number[] = [];
  for (const char of text) {
    let carry = BASE58_INDEX.get(char);
    if (carry === undefined) return null;
    for (let i = 0; i < bytes.length; i++) {
      carry += (bytes[i] ?? 0) * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  // Each leading '1' is a leading zero byte.
  for (const char of text) {
    if (char !== "1") break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

/** A Solana address: base58 that decodes to exactly 32 bytes (32–44 characters). */
export function isSolanaAddress(text: string): boolean {
  if (text.length < 32 || text.length > 44) return false;
  return base58Decode(text)?.length === 32;
}

export const API_ERROR_CODES = [
  "invalid_request",
  "invalid_wallet",
  "bot",
  "not_found",
  "rate_limited",
  "daily_cap",
  "unsupported_fiat",
  "internal",
  // M4-02 cleanup plan: the Solana read failed, or the server has no RPC configured.
  "upstream_error",
  "not_configured",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const apiErrorSchema = z.object({ code: z.enum(API_ERROR_CODES), message: z.string() });
export type ApiError = z.infer<typeof apiErrorSchema>;

export const walletSchema = z.string().trim().refine(isSolanaAddress, "not a Solana address");

export const createScanBodySchema = z.object({ wallet: walletSchema });
export type CreateScanBody = z.infer<typeof createScanBodySchema>;

export const scanIdSchema = z.string().refine(isScanId, "not a scan id");

export const createScanResponseSchema = z.object({ id: scanIdSchema, status: z.enum(SCAN_STATUSES) });
export type CreateScanResponse = z.infer<typeof createScanResponseSchema>;

export const scanStatusResponseSchema = z.object({
  id: scanIdSchema,
  wallet: z.string(),
  status: z.enum(SCAN_STATUSES),
  historyCoverage: z.enum(HISTORY_COVERAGES).nullable(),
  historyCoverageReason: z.string().nullable(),
  /** For `pre_2022_gap` (M1-05): transactions read from before December 2022 (slot 111,491,819); else null. */
  historyGapTransactions: z.number().int().nullable(),
  /** Token movements (legs) the scan read, once the read has finished; null before. Pairs with `counters.legsPriced`. */
  legsTotal: z.number().int().nullable(),
  /** Needs-review counts keyed by reason. */
  pricingCoverage: z.record(z.string(), z.number()),
  counters: z.object({
    txTotal: z.number().int(),
    txRead: z.number().int(),
    legsPriced: z.number().int(),
    cgCalls: z.number().int(),
    cgCacheHits: z.number().int(),
    heliusCredits: z.number().int(),
    stepCount: z.number().int(),
  }),
  errorCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type ScanStatusResponse = z.infer<typeof scanStatusResponseSchema>;

// GET /api/scans/:id/events (M1-03): the scan's raw events and legs, oldest first, keyset-paginated on
// (block_time, signature, ix_index). M2-07 extends each leg with its price.
export const EVENTS_PAGE_DEFAULT = 100;
export const EVENTS_PAGE_MAX = 500;

/**
 * `all`: every event (M1-05's list while the scan runs). `fix`: the fix list (M2-07): non-spam events that moved
 * at least one token. `spam`: only the spam events (the fix list's collapsed spam row).
 */
export const EVENT_VIEWS = ["all", "fix", "spam"] as const;
export type EventView = (typeof EVENT_VIEWS)[number];

const tierList = z
  .string()
  .max(200)
  .transform((s) => [...new Set(s.split(",").map((t) => t.trim()).filter(Boolean))])
  .pipe(z.array(z.enum(PRICE_TIERS)).max(PRICE_TIERS.length));

export const eventsQuerySchema = z.object({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(EVENTS_PAGE_MAX).default(EVENTS_PAGE_DEFAULT),
  /** Checked against `FIAT_CURRENCIES` separately, so an unknown code gets its own error. */
  fiat: z.string().max(10).optional(),
  view: z.enum(EVENT_VIEWS).default("all"),
  /** Comma-separated tiers: keeps events whose main token movement has one of them. */
  tier: tierList.optional(),
  /** A needs_review reason: keeps events whose main token movement is needs_review for it. */
  reason: z.enum(NEEDS_REVIEW_REASONS).optional(),
  /** One leg (the receipt drawer): returns its event alone, with the full receipt. */
  leg: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
});

/** A leg's price in the requested fiat, applied at read time from `fx_hourly` (M2-03). */
export const legPriceSchema = z.object({
  tier: z.enum(PRICE_TIERS),
  /** Decimal string; null for `needs_review`. */
  usdUnitPrice: z.string().nullable(),
  /** Decimal string; null when `fx` is `fx_gap` (show the USD value with an "FX gap" note) or unpriced. */
  fiatUnitPrice: z.string().nullable(),
  fx: z.enum(["ok", "fx_gap"]).nullable(),
  /** The `fx_hourly` hour used; null for USD or no rate. */
  rateHour: z.iso.datetime().nullable(),
  /** Set exactly for `needs_review`. */
  reason: z.string().nullable(),
  /** The assignment's receipt (`receipts.id`); null for `needs_review`. */
  receiptId: z.number().int().nullable(),
  /** Receipt summary: the kind of record the number rests on, and its label (e.g. "no market"). */
  source: z.enum(RECEIPT_SOURCES).nullable(),
  label: z.string().nullable(),
});

export const legResponseSchema = z.object({
  /** `legs.id`: the receipt drawer's `?receipt=` value. */
  id: z.number().int(),
  n: z.number().int(),
  mint: z.string(),
  /** Known by mint (SOL, USDC, USDT) or sanitised by `src/core/ledger/symbol.ts`; null when there is none. */
  symbol: z.string().nullable(),
  /** u64 as a base-10 string. */
  rawAmount: z.string().regex(/^\d+$/),
  decimals: z.number().int(),
  direction: z.enum(LEG_DIRECTIONS),
  uiMultiplier: z.string().nullable(),
  role: z.enum(LEG_ROLES),
  /** Null until the leg is priced. */
  price: legPriceSchema.nullable(),
  /** Exact USD value of the movement (amount × unit price); null when unpriced. */
  usdValue: z.string().nullable(),
  /** The same in the requested fiat; null when unpriced or with no rate (`fx_gap`). */
  fiatValue: z.string().nullable(),
});

export const eventResponseSchema = z.object({
  signature: z.string(),
  ixIndex: z.number().int(),
  slot: z.number().int(),
  blockTime: z.iso.datetime(),
  kind: z.enum(EVENT_KINDS),
  notes: z.record(z.string(), z.unknown()).nullable(),
  legs: z.array(legResponseSchema),
  /** The main token movement's `n`: first trade leg in a token other than SOL/USDC/USDT, else first trade leg, else first leg. */
  primaryLeg: z.number().int().nullable(),
  /** The main token movement's tier and needs_review reason: the row's badge. Null until priced. */
  tier: z.enum(PRICE_TIERS).nullable(),
  reason: z.string().nullable(),
  /** Value at stake: the largest exact USD value among the event's priced legs (the sort key), and in fiat. */
  valueUsd: z.string().nullable(),
  valueFiat: z.string().nullable(),
});

/** Fix-list counts over the whole scan (first page only). Events, not token movements. */
export const fixSummarySchema = z.object({
  /** Non-spam events that moved at least one token. */
  events: z.number().int(),
  /** "Before": of those, events that moved a token other than SOL, USDC or USDT. */
  before: z.number().int(),
  /** "After": of the "before" events, those whose main token movement is still needs_review (they are in the Needs review filter). */
  after: z.number().int(),
  /** Events by the tier of their main token movement. */
  tiers: z.record(z.string(), z.number().int()),
  /** needs_review events by the reason of their main token movement. */
  reasons: z.record(z.string(), z.number().int()),
  /** Spam events (kept, not priced). */
  spam: z.number().int(),
  /** The oldest event read, for the `tx_cap` banner ("back to {date}"). */
  oldestBlockTime: z.iso.datetime().nullable(),
});
export type FixSummary = z.infer<typeof fixSummarySchema>;

/** `scans.pricing_coverage` as stored (token movements), with each coverage fact as its plain sentence. */
export const pricingCoverageResponseSchema = z.object({
  legsTotal: z.number().int().nullable(),
  priced: z.record(z.string(), z.number().int()),
  needsReview: z.record(z.string(), z.number().int()),
  spamExcluded: z.number().int().nullable(),
  facts: z.array(z.string()),
});
export type PricingCoverageResponse = z.infer<typeof pricingCoverageResponseSchema>;

/** `PoolChoiceReason` / `PoolRejectReason` (src/core/pricing/types.ts): a code plus its values, never prose. */
const poolChoiceReasonSchema = z.discriminatedUnion("code", [
  z.object({ code: z.literal("canonical_sol_usdc") }),
  z.object({ code: z.literal("bonding_curve"), graduatedAt: z.string().nullable() }),
  z.object({ code: z.literal("migrated_pool"), bondingCurve: z.string(), graduatedAt: z.string() }),
  z.object({ code: z.literal("most_reserve"), reserveUsd: z.string().nullable() }),
  z.object({ code: z.literal("traded_in_window") }),
]);
const poolRejectReasonSchema = z.discriminatedUnion("code", [
  z.object({ code: z.literal("created_after_event"), createdAt: z.string() }),
  z.object({ code: z.literal("not_base_token") }),
  z.object({ code: z.literal("graduated_before_event"), graduatedAt: z.string() }),
  z.object({ code: z.literal("no_candle_at_time") }),
  z.object({ code: z.literal("no_trade_in_slot") }),
  z.object({ code: z.literal("no_trade_within_60s") }),
]);

/** `PriceReceipt` (src/core/pricing/types.ts) as M2-06 stores it in `price_assignments.receipt_detail`. */
export const priceReceiptSchema = z.object({
  tier: z.enum(PRICE_TIERS),
  source: z.enum(RECEIPT_SOURCES),
  receiptIds: z.array(z.number().int()),
  role: z.enum(["token", "reference", "liquid", "derived"]),
  pricedFrom: z.number().int(),
  sourceMint: z.string(),
  sourceUsd: z.string(),
  ratio: z.string().nullable(),
  unitPriceExact: z.string(),
  trade: z.object({ id: z.string().nullable(), txSignature: z.string(), pool: z.string(), dex: z.string().nullable(), block: z.number().int() }).nullable(),
  candle: z
    .object({
      pool: z.string(),
      timeframe: z.string(),
      ts: z.string(),
      close: z.string(),
      open: z.string().optional(),
      high: z.string().optional(),
      low: z.string().optional(),
      why: z.string().optional(),
    })
    .nullable(),
  bound: z.object({ relative: z.string(), status: z.enum(["placeholder", "measured"]) }).nullable(),
  notes: z.array(z.string()),
  scaled: z
    .object({
      multiplier: z.string(),
      source: z.object({
        kind: z.enum(["update", "reassertion", "mint_config"]),
        signature: z.string().nullable(),
        slot: z.number().int().nullable(),
        effectiveTimestamp: z.number(),
      }),
      basis: z.string(),
      unscaledAmount: z.string(),
      uiAmount: z.string(),
      usdValue: z.string(),
    })
    .nullable(),
  label: z.string().nullable().optional(),
  sameBlock: z
    .object({
      pool: z.string(),
      slot: z.number().int(),
      match: z.enum(["same_slot", "nearest_60s"]),
      window: z.object({ from: z.string(), to: z.string() }),
      tradeIds: z.array(z.string()),
    })
    .nullable()
    .optional(),
  poolChoice: z
    .object({ chosen: z.string(), reason: poolChoiceReasonSchema, rejected: z.array(z.object({ pool: z.string(), reason: poolRejectReasonSchema })) })
    .nullable()
    .optional(),
  implied: z
    .object({
      pricedFirstLeg: z.number().int(),
      pricedFirstMint: z.string(),
      /** The tier that priced the first leg; absent on receipts stored before the M2-07 owner decision. */
      pricedFirstTier: z.enum(["own_fill", "own_fill_candle_ref", "stable_reference", "same_block", "candle"]).optional(),
      otherLeg: z.number().int(),
      otherMint: z.string(),
      ratio: z.string(),
    })
    .nullable()
    .optional(),
  coinPrice: z
    .object({ coinId: z.string(), vsCurrency: z.literal("usd"), interval: z.literal("hourly"), pointAt: z.string() })
    .nullable()
    .optional(),
  inactive: z
    .object({
      lastTradeAt: z.string(),
      daysBefore: z.number().int(),
      staleUsd: z.string(),
      totalReserveUsd: z.string().nullable(),
      deadRule: z.string().nullable(),
    })
    .nullable()
    .optional(),
});
export type PriceReceiptResponse = z.infer<typeof priceReceiptSchema>;

/** One CoinGecko request behind a price: path and params exactly as sent (never a key), when, and the body's SHA-256. */
export const receiptSourceSchema = z.object({
  id: z.number().int(),
  endpoint: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  fetchedAt: z.iso.datetime(),
  responseSha256: z.string().regex(/^[0-9a-f]{64}$/),
  pool: z.string().nullable(),
  dex: z.string().nullable(),
  block: z.number().int().nullable(),
  candleTs: z.iso.datetime().nullable(),
});
export type ReceiptSource = z.infer<typeof receiptSourceSchema>;

/** `?leg=`: the full receipt of one leg. `detail` is null exactly for needs_review (no receipt by rule). */
export const legReceiptSchema = z.object({
  legId: z.number().int(),
  n: z.number().int(),
  detail: priceReceiptSchema.nullable(),
  sources: z.array(receiptSourceSchema),
  links: z.array(z.object({ kind: z.enum(RECEIPT_LINK_KINDS), url: z.string() })),
});
export type LegReceipt = z.infer<typeof legReceiptSchema>;

export const eventsResponseSchema = z.object({
  events: z.array(eventResponseSchema),
  /** Pass back as `?cursor=` for the next page; null on the last page. */
  nextCursor: z.string().nullable(),
  /** The currency of every `fiatUnitPrice` (default `usd`). */
  fiat: z.enum(FIAT_CURRENCIES),
  /** "FX: hourly, CoinGecko". */
  fxLabel: z.string(),
  /** `loading` while a background load fills missing rates: the UI shows "loading rates". */
  fxStatus: z.enum(["ready", "loading"]),
  /** Fix-list counts; set on the first page (no cursor, no leg). */
  summary: fixSummarySchema.nullable(),
  /** `scans.pricing_coverage`; null until pricing ends. */
  coverage: pricingCoverageResponseSchema.nullable(),
  /** Set with `?leg=`. */
  receipt: legReceiptSchema.nullable(),
});
export type EventsResponse = z.infer<typeof eventsResponseSchema>;
export type EventResponse = z.infer<typeof eventResponseSchema>;
export type LegResponse = z.infer<typeof legResponseSchema>;

/**
 * Keyset position of an event: the last event of a page. Pages are ordered by value at stake (USD, rounded to
 * `VALUE_SORT_SCALE` digits) descending with unpriced events last, then oldest first.
 */
export interface EventCursor {
  /** The event's sort value; null for an event with no priced leg. */
  valueUsd: string | null;
  blockTime: Date;
  signature: string;
  ixIndex: number;
}

/** Fractional digits of the value-at-stake sort key. */
export const VALUE_SORT_SCALE = 24;

const CURSOR_RE = /^(-|\d{1,40}(?:\.\d{1,24})?)\|(\d{1,16})\|([1-9A-HJ-NP-Za-km-z]{32,90})\|(\d{1,6})$/;

/** Opaque, URL-safe cursor: base64url of `<valueUsd or ->|<blockTimeMs>|<signature>|<ixIndex>`. */
export function encodeEventCursor(c: EventCursor): string {
  const raw = `${c.valueUsd ?? "-"}|${c.blockTime.getTime()}|${c.signature}|${c.ixIndex}`;
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeEventCursor(cursor: string): EventCursor | null {
  let raw: string;
  try {
    raw = atob(cursor.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
  const m = CURSOR_RE.exec(raw);
  if (!m) return null;
  return { valueUsd: m[1] === "-" ? null : (m[1] ?? null), blockTime: new Date(Number(m[2])), signature: m[3] ?? "", ixIndex: Number(m[4]) };
}

/** GET /api/scans/:id/exports/koinly-custom-prices query (M3-03): `mint` asks for that token's CSV. */
export const koinlyExportQuerySchema = z.object({ mint: z.string().refine(isSolanaAddress, "not a mint address").optional() }).strict();

/** GET /api/scans/:id/exports/koinly-custom-prices without `mint`: the per-token upload list. */
export const koinlyIndexResponseSchema = z.object({
  /** Tokens to upload, by USD value at stake descending. */
  tokens: z.array(
    z.object({
      mint: z.string(),
      symbol: z.string().nullable(),
      rows: z.number().int().positive(),
      valueUsd: z.string(),
      needsReview: z.number().int().nonnegative(),
      fileName: z.string(),
    }),
  ),
  /** `needs_review` token movements left out of every file. */
  excluded: z.number().int().nonnegative(),
  /** False while the scan is still pricing: the list can still grow. */
  pricingDone: z.boolean(),
  attribution: z.literal("Data by CoinGecko API"),
});
export type KoinlyIndexResponse = z.infer<typeof koinlyIndexResponseSchema>;
