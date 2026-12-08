// The /api/rpc allowlist (ADR 0009, M4-01): which JSON-RPC calls the browser may make through the server's
// key-bearing RPC URL, and the exact params forwarded. Pure: the route reads the body, this decides.
// Anything not listed is refused, so the proxy can never send a transaction or run an expensive scan
// (`sendTransaction`, `getProgramAccounts`, …) on the project's Helius budget.
import { z } from "zod";
import { base58Decode, isSolanaAddress } from "@/core/scans/api-schemas";

export const RPC_ALLOWED_METHODS = ["getLatestBlockhash", "getMultipleAccounts", "getSignatureStatuses", "simulateTransaction"] as const;
export type RpcAllowedMethod = (typeof RPC_ALLOWED_METHODS)[number];

/** Largest request body the proxy reads (bytes). A Solana transaction is ≤ 1232 bytes; 64 KB is ample. */
export const RPC_MAX_BODY_BYTES = 64 * 1024;
/** RPC node limits: getMultipleAccounts ≤ 100 keys, getSignatureStatuses ≤ 256 signatures. */
export const RPC_MAX_ACCOUNTS = 100;
export const RPC_MAX_SIGNATURES = 256;
/** base64 of the 1232-byte packet limit. */
const MAX_TX_BASE64_CHARS = Math.ceil(1232 / 3) * 4;

/**
 * Per-IP budget on /api/rpc: a burst of 60 calls, refilled at 1 per second. A cleanup run needs a handful
 * (blockhash, accounts, one simulation per transaction, status polls); a scripted abuser is held to 1 RPS.
 */
export const RPC_IP_BUCKET = { capacity: 60, refillPerSecond: 1 } as const;
export const rpcIpBucketKey = (ipHash: string): string => `rpc:ip:${ipHash}`;

export const RPC_COMMITMENTS = ["processed", "confirmed", "finalized"] as const;
export const DEFAULT_SIMULATE_COMMITMENT = "confirmed";

export const RPC_PROXY_ERROR_CODES = [
  "invalid_request",
  "batch_not_supported",
  "payload_too_large",
  "method_not_allowed",
  "invalid_params",
  "rate_limited",
  "upstream_timeout",
  "upstream_error",
  "not_configured",
] as const;
export type RpcProxyErrorCode = (typeof RPC_PROXY_ERROR_CODES)[number];

const commitment = z.enum(RPC_COMMITMENTS);
const slot = z.number().int().nonnegative();
const address = z.string().refine(isSolanaAddress, "not a Solana address");
const signature = z.string().refine((s) => s.length <= 88 && base58Decode(s)?.length === 64, "not a transaction signature");
const base64Tx = z.string().min(4).max(MAX_TX_BASE64_CHARS).regex(/^[A-Za-z0-9+/]+={0,2}$/, "not base64");

const blockhashParams = z.union([z.tuple([]), z.tuple([z.object({ commitment: commitment.optional(), minContextSlot: slot.optional() }).strict()])]);

const accountsConfig = z
  .object({
    encoding: z.enum(["base64", "base64+zstd", "jsonParsed"]).optional(),
    commitment: commitment.optional(),
    minContextSlot: slot.optional(),
    dataSlice: z.object({ offset: slot, length: slot }).strict().optional(),
  })
  .strict();
const accountsList = z.array(address).min(1).max(RPC_MAX_ACCOUNTS);
const multipleAccountsParams = z.union([z.tuple([accountsList]), z.tuple([accountsList, accountsConfig])]);

const signaturesList = z.array(signature).min(1).max(RPC_MAX_SIGNATURES);
const statusesConfig = z.object({ searchTransactionHistory: z.boolean().optional() }).strict();
const signatureStatusesParams = z.union([z.tuple([signaturesList]), z.tuple([signaturesList, statusesConfig])]);

const simulateConfig = z
  .object({
    encoding: z.literal("base64").optional(),
    sigVerify: z.boolean().optional(),
    replaceRecentBlockhash: z.boolean().optional(),
    commitment: commitment.optional(),
    minContextSlot: slot.optional(),
    innerInstructions: z.boolean().optional(),
  })
  .strict();
const simulateParams = z.union([z.tuple([base64Tx]), z.tuple([base64Tx, simulateConfig])]);

/** The JSON-RPC 2.0 envelope of ONE call. Batches are refused before this runs. */
export const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(128), z.number().int(), z.null()]),
  method: z.string().min(1).max(64),
  params: z.array(z.unknown()).max(2).optional(),
});

export interface ForwardCall {
  id: string | number | null;
  method: RpcAllowedMethod;
  params: unknown[];
}

export type ProxyDecision =
  | { ok: true; call: ForwardCall }
  | { ok: false; status: 400 | 403; code: RpcProxyErrorCode; message: string };

export function isAllowedMethod(method: string): method is RpcAllowedMethod {
  return (RPC_ALLOWED_METHODS as readonly string[]).includes(method);
}

/**
 * `simulateTransaction` always runs with `sigVerify: false` (the user has not signed yet), keeps the client's
 * `replaceRecentBlockhash`, and uses an allowlisted commitment (default `confirmed`).
 */
function forceSimulateParams(params: z.infer<typeof simulateParams>): unknown[] {
  const [tx, config] = params;
  const forced: Record<string, unknown> = {
    encoding: "base64",
    sigVerify: false,
    replaceRecentBlockhash: config?.replaceRecentBlockhash ?? false,
    commitment: config?.commitment ?? DEFAULT_SIMULATE_COMMITMENT,
  };
  if (config?.minContextSlot !== undefined) forced.minContextSlot = config.minContextSlot;
  if (config?.innerInstructions !== undefined) forced.innerInstructions = config.innerInstructions;
  return [tx, forced];
}

function forwardParams(method: RpcAllowedMethod, raw: unknown[]): unknown[] | null {
  switch (method) {
    case "getLatestBlockhash":
      return blockhashParams.safeParse(raw).success ? raw : null;
    case "getMultipleAccounts":
      return multipleAccountsParams.safeParse(raw).success ? raw : null;
    case "getSignatureStatuses":
      return signatureStatusesParams.safeParse(raw).success ? raw : null;
    case "simulateTransaction": {
      const parsed = simulateParams.safeParse(raw);
      return parsed.success ? forceSimulateParams(parsed.data) : null;
    }
  }
}

/** Decides one parsed JSON body: the call to forward, or the refusal. */
export function decideRpcRequest(body: unknown): ProxyDecision {
  if (Array.isArray(body)) return { ok: false, status: 400, code: "batch_not_supported", message: "Batch requests are not supported: send one JSON-RPC call per request." };
  const envelope = jsonRpcRequestSchema.safeParse(body);
  if (!envelope.success) return { ok: false, status: 400, code: "invalid_request", message: "Body must be one JSON-RPC 2.0 call: {jsonrpc, id, method, params}." };
  const { id, method, params = [] } = envelope.data;
  if (!isAllowedMethod(method)) {
    return { ok: false, status: 403, code: "method_not_allowed", message: `Only ${RPC_ALLOWED_METHODS.join(", ")} are allowed.` };
  }
  const forwarded = forwardParams(method, params);
  if (!forwarded) return { ok: false, status: 400, code: "invalid_params", message: `The params for ${method} are not valid.` };
  return { ok: true, call: { id, method, params: forwarded } };
}
