// Request/response contracts for /api/scans, shared by the route handlers and the client (M1-05).
// One error shape everywhere: `{ code, message }`.
import { z } from "zod";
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
