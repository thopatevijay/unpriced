/**
 * zod schemas for Helius `getTransactionsForAddress` (gTFA) responses.
 * Built from responses recorded on 2026-12-05 (M0-03, tests/fixtures/helius) and the Helius API
 * reference. M1-03 (history reader) reuses these at the trust boundary.
 *
 * Amounts stay strings (`uiTokenAmount.amount`) — never floats until display.
 * Unknown fields pass through (`looseObject`): Helius may add fields; the normaliser reads only
 * what it needs, and the fixtures keep the full body.
 */
import { z } from "zod";

/** `"<slot>:<position>"`, e.g. `"385112233:17"`. Opaque to callers; null on the last page. */
export const paginationTokenSchema = z
  .string()
  .regex(/^\d+:\d+$/, "gTFA paginationToken is <slot>:<position>");

export const gtfaSignatureItemSchema = z.looseObject({
  signature: z.string().min(64).max(90),
  slot: z.number().int().nonnegative(),
  transactionIndex: z.number().int().nonnegative(),
  err: z.unknown().nullable(),
  memo: z.string().nullable(),
  blockTime: z.number().int().nullable(),
  confirmationStatus: z.enum(["processed", "confirmed", "finalized"]).nullable(),
});

const uiTokenAmountSchema = z.looseObject({
  amount: z.string().regex(/^\d+$/),
  decimals: z.number().int().nonnegative(),
  uiAmountString: z.string().optional(),
});

export const tokenBalanceSchema = z.looseObject({
  accountIndex: z.number().int().nonnegative(),
  mint: z.string(),
  owner: z.string().optional(),
  programId: z.string().optional(),
  uiTokenAmount: uiTokenAmountSchema,
});

export const txMetaSchema = z.looseObject({
  err: z.unknown().nullable(),
  fee: z.number().int().nonnegative(),
  preBalances: z.array(z.number().int().nonnegative()),
  postBalances: z.array(z.number().int().nonnegative()),
  preTokenBalances: z.array(tokenBalanceSchema).optional(),
  postTokenBalances: z.array(tokenBalanceSchema).optional(),
  innerInstructions: z.array(z.unknown()).nullable().optional(),
  logMessages: z.array(z.string()).nullable().optional(),
});

/** `jsonParsed` encoding: accountKeys are objects; `json` encoding: plain strings. */
const accountKeySchema = z.union([
  z.string(),
  z.looseObject({ pubkey: z.string(), signer: z.boolean(), writable: z.boolean() }),
]);

export const gtfaFullItemSchema = z.looseObject({
  slot: z.number().int().nonnegative(),
  transactionIndex: z.number().int().nonnegative(),
  blockTime: z.number().int().nullable().optional(),
  version: z.union([z.literal("legacy"), z.number().int()]).optional(),
  meta: txMetaSchema.nullable(),
  transaction: z.looseObject({
    signatures: z.array(z.string()).min(1),
    message: z.looseObject({
      accountKeys: z.array(accountKeySchema),
      instructions: z.array(z.unknown()),
    }),
  }),
});

const resultOf = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), paginationToken: paginationTokenSchema.nullable() });

export const gtfaSignaturesResultSchema = resultOf(gtfaSignatureItemSchema);
export const gtfaFullResultSchema = resultOf(gtfaFullItemSchema);

export const jsonRpcErrorSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).nullable(),
  error: z.looseObject({ code: z.number().int(), message: z.string() }),
});

export const gtfaSignaturesResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  result: gtfaSignaturesResultSchema,
});

export const gtfaFullResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  result: gtfaFullResultSchema,
});

export type GtfaSignatureItem = z.infer<typeof gtfaSignatureItemSchema>;
export type GtfaFullItem = z.infer<typeof gtfaFullItemSchema>;
export type GtfaSignaturesResult = z.infer<typeof gtfaSignaturesResultSchema>;
export type GtfaFullResult = z.infer<typeof gtfaFullResultSchema>;
export type JsonRpcError = z.infer<typeof jsonRpcErrorSchema>;
