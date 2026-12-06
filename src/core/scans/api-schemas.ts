// Request/response contracts for /api/scans, shared by the route handlers and the client (M1-05).
// One error shape everywhere: `{ code, message }`.
import { z } from "zod";
import { EVENT_KINDS, LEG_DIRECTIONS, LEG_ROLES } from "../ledger/types";
import { FIAT_CURRENCIES } from "../pricing/currencies";
import { PRICE_TIERS } from "../pricing/types";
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
  /** Needs-review counts keyed by reason. */
  pricingCoverage: z.record(z.string(), z.number()),
  counters: z.object({
    txTotal: z.number().int(),
    txRead: z.number().int(),
    legsPriced: z.number().int(),
    cgCalls: z.number().int(),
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

export const eventsQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(EVENTS_PAGE_MAX).default(EVENTS_PAGE_DEFAULT),
  /** Checked against `FIAT_CURRENCIES` separately, so an unknown code gets its own error. */
  fiat: z.string().max(10).optional(),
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
});

export const legResponseSchema = z.object({
  n: z.number().int(),
  mint: z.string(),
  /** u64 as a base-10 string. */
  rawAmount: z.string().regex(/^\d+$/),
  decimals: z.number().int(),
  direction: z.enum(LEG_DIRECTIONS),
  uiMultiplier: z.string().nullable(),
  role: z.enum(LEG_ROLES),
  /** Null until the leg is priced. */
  price: legPriceSchema.nullable(),
});

export const eventResponseSchema = z.object({
  signature: z.string(),
  ixIndex: z.number().int(),
  slot: z.number().int(),
  blockTime: z.iso.datetime(),
  kind: z.enum(EVENT_KINDS),
  notes: z.record(z.string(), z.unknown()).nullable(),
  legs: z.array(legResponseSchema),
});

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
});
export type EventsResponse = z.infer<typeof eventsResponseSchema>;
export type EventResponse = z.infer<typeof eventResponseSchema>;
export type LegResponse = z.infer<typeof legResponseSchema>;

/** Keyset position of an event: the last event of a page. */
export interface EventCursor {
  blockTime: Date;
  signature: string;
  ixIndex: number;
}

const CURSOR_RE = /^(\d{1,16})\.([1-9A-HJ-NP-Za-km-z]{32,90})\.(\d{1,6})$/;

/** Opaque, URL-safe cursor: base64url of `<blockTimeMs>.<signature>.<ixIndex>`. */
export function encodeEventCursor(c: EventCursor): string {
  const raw = `${c.blockTime.getTime()}.${c.signature}.${c.ixIndex}`;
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
  return { blockTime: new Date(Number(m[1])), signature: m[2] ?? "", ixIndex: Number(m[3]) };
}
