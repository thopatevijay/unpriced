// Helius `getTransactionsForAddress` (gTFA) client (ADR 0004, M1-03). Every call: the shared token
// bucket first, a timeout, zod validation, and backoff with jitter on 429 / 5xx / network errors that
// honours `Retry-After`. Protocol facts from M0-03 (docs/evidence/helius-gtfa.md, BL-01 7438225591):
//   - the end of history is ONLY `paginationToken: null` (a short page still carries a token);
//   - invalid params answer HTTP 200 with a JSON-RPC `error`;
//   - 429 is plain text `Too Many Requests` with `retry-after`, never JSON;
//   - no header carries credits: they are metered from Helius's published pricing.
// The RPC URL carries the API key. It is never logged, stored or put in an error message.
import { z } from "zod";
import { parseRetryAfter } from "@/adapters/http/retry";
import {
  gtfaFullResultSchema,
  gtfaSignaturesResultSchema,
  jsonRpcErrorSchema,
  type GtfaFullItem,
  type GtfaSignatureItem,
} from "./gtfa-schema";
import { tokenAccountsRequest, type TokenAccountCaller } from "./token-accounts";

export const HELIUS_MAINNET = "https://mainnet.helius-rpc.com/";
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_ATTEMPTS = 5;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 30_000;

export type GtfaMode = "signatures" | "full";

export interface GtfaFilters {
  tokenAccounts: "balanceChanged" | "all" | "none";
  slot?: { gte?: number; lte?: number; lt?: number; gt?: number };
}

export interface GtfaRequest {
  sortOrder: "asc" | "desc";
  limit: number;
  paginationToken?: string | null;
  filters: GtfaFilters;
}

export interface GtfaPage<T> {
  data: T[];
  paginationToken: string | null;
  /** Credits this call cost, from Helius's metering (failed attempts cost 0). */
  credits: number;
  attempts: number;
}

/** A gTFA mode, or another JSON-RPC method the adapter calls (M2-09: `getAccountInfo`; M4-02: `getTokenAccountsByOwner`). */
export type RpcLabel = GtfaMode | "accountInfo" | "tokenAccounts";

export interface AttemptInfo {
  mode: RpcLabel;
  attempt: number;
  httpStatus: number | null;
  ms: number;
  /** Set when the client will retry after this many milliseconds. */
  retryInMs: number | null;
  error: string | null;
}

export interface HeliusClientOptions {
  /** Key-bearing RPC URL. Never logged. */
  rpcUrl: string;
  fetch?: typeof fetch;
  /** Waits for a token from the shared bucket before every HTTP attempt. */
  acquire?: () => Promise<void>;
  timeoutMs?: number;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Observability hook: one call per HTTP attempt (no URL, no body). */
  onAttempt?: (info: AttemptInfo) => void;
}

export interface HeliusHistoryClient {
  signatures(address: string, req: GtfaRequest): Promise<GtfaPage<GtfaSignatureItem>>;
  full(address: string, req: GtfaRequest): Promise<GtfaPage<GtfaFullItem>>;
}

export type HeliusErrorCode = "config" | "http" | "rpc" | "timeout" | "network" | "invalid_response";

export class HeliusError extends Error {
  override name = "HeliusError";
  constructor(
    readonly code: HeliusErrorCode,
    message: string,
    readonly httpStatus: number | null = null,
    readonly rpcCode: number | null = null,
  ) {
    super(message);
  }
}

/** Credits per Helius metering (read 2026-12-05): signatures 10 flat; full 10 per 100 txs, min 10. */
export function gtfaCredits(mode: GtfaMode, items: number): number {
  return mode === "signatures" ? 10 : Math.max(10, Math.ceil(items / 100) * 10);
}

export { parseRetryAfter };

/** Full-jitter exponential backoff, never below `Retry-After`. */
export function retryDelayMs(attempt: number, retryAfterMs: number | null, random: () => number): number {
  const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
  const backoff = ceiling / 2 + random() * (ceiling / 2);
  if (retryAfterMs === null) return Math.round(backoff);
  return retryAfterMs + Math.round(random() * 250);
}

/** The mainnet RPC URL: `SOLANA_RPC_URL` if set, else Helius from `HELIUS_API_KEY`. */
export function heliusRpcUrl(env: Record<string, string | undefined>): string {
  const override = env.SOLANA_RPC_URL?.trim();
  if (override) return override;
  const key = env.HELIUS_API_KEY?.trim();
  if (!key) throw new HeliusError("config", "Helius is not configured: HELIUS_API_KEY is not set");
  return `${HELIUS_MAINNET}?api-key=${encodeURIComponent(key)}`;
}

/** Removes the URL and every query value of it (the key) from `text`. */
function scrubber(rpcUrl: string): (text: string) => string {
  const secrets = [rpcUrl];
  try {
    const u = new URL(rpcUrl);
    u.searchParams.forEach((v) => {
      if (v) secrets.push(v, encodeURIComponent(v));
    });
    if (u.password) secrets.push(u.password);
  } catch {
    // not a URL: the whole string is the only secret
  }
  const sorted = [...new Set(secrets)].filter(Boolean).sort((a, b) => b.length - a.length);
  return (text) => sorted.reduce((t, s) => t.split(s).join("[redacted]"), text);
}

const RETRYABLE_RPC_CODES = new Set([-32005, -32603]);
const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The shared transport: bucket, timeout, retries with jitter, JSON-RPC envelope; key never surfaces. */
function createRpcCaller(options: HeliusClientOptions) {
  const doFetch = options.fetch ?? fetch;
  const acquire = options.acquire ?? (async () => {});
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const sleep = options.sleep ?? sleepReal;
  const random = options.random ?? Math.random;
  const scrub = scrubber(options.rpcUrl);
  let nextId = 1;

  type Outcome = { ok: true; result: unknown } | { ok: false; error: HeliusError; retryable: boolean; retryAfterMs: number | null };

  async function attemptOnce(mode: RpcLabel, method: string, params: unknown[]): Promise<Outcome & { status: number | null }> {
    const body = JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params });

    let res: Response;
    let text: string;
    try {
      res = await doFetch(options.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      const detail = err instanceof Error ? `${err.name}: ${err.message}` : "unknown";
      const error = timedOut
        ? new HeliusError("timeout", `Helius ${mode} call timed out after ${timeoutMs} ms`)
        : new HeliusError("network", scrub(`Helius ${mode} call failed (${detail})`));
      return { ok: false, error, retryable: true, retryAfterMs: null, status: null };
    }

    const status = res.status;
    if (status === 429 || status >= 500) {
      const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
      return { ok: false, error: new HeliusError("http", `Helius ${mode} call: HTTP ${status}`, status), retryable: true, retryAfterMs, status };
    }
    if (status !== 200) {
      return { ok: false, error: new HeliusError("http", `Helius ${mode} call: HTTP ${status}`, status), retryable: false, retryAfterMs: null, status };
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, error: new HeliusError("invalid_response", `Helius ${mode} call: body is not JSON`, status), retryable: true, retryAfterMs: null, status };
    }
    const rpcError = jsonRpcErrorSchema.safeParse(json);
    if (rpcError.success) {
      const { code, message } = rpcError.data.error;
      const error = new HeliusError("rpc", scrub(`Helius ${mode} call: JSON-RPC ${code} ${message.slice(0, 200)}`), status, code);
      return { ok: false, error, retryable: RETRYABLE_RPC_CODES.has(code), retryAfterMs: null, status };
    }
    const envelope = z.object({ jsonrpc: z.literal("2.0"), result: z.unknown() }).safeParse(json);
    if (!envelope.success) {
      return { ok: false, error: new HeliusError("invalid_response", `Helius ${mode} call: not a JSON-RPC result`, status), retryable: false, retryAfterMs: null, status };
    }
    return { ok: true, result: envelope.data.result, status };
  }

  return async function call(mode: RpcLabel, method: string, params: unknown[]): Promise<{ result: unknown; attempts: number }> {
    for (let attempt = 1; ; attempt++) {
      await acquire();
      const started = Date.now();
      const out = await attemptOnce(mode, method, params);
      const ms = Date.now() - started;
      if (out.ok) {
        options.onAttempt?.({ mode, attempt, httpStatus: out.status, ms, retryInMs: null, error: null });
        return { result: out.result, attempts: attempt };
      }
      const willRetry = out.retryable && attempt < maxAttempts;
      const retryInMs = willRetry ? retryDelayMs(attempt, out.retryAfterMs, random) : null;
      options.onAttempt?.({ mode, attempt, httpStatus: out.status, ms, retryInMs, error: out.error.message });
      if (retryInMs === null) throw out.error;
      await sleep(retryInMs);
    }
  };
}

function gtfaParams(mode: GtfaMode, address: string, req: GtfaRequest): unknown[] {
  const config: Record<string, unknown> = {
    transactionDetails: mode,
    sortOrder: req.sortOrder,
    limit: req.limit,
    filters: req.filters,
  };
  if (mode === "full") Object.assign(config, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 });
  if (req.paginationToken) config.paginationToken = req.paginationToken;
  return [address, config];
}

export function createHeliusClient(options: HeliusClientOptions): HeliusHistoryClient {
  const call = createRpcCaller(options);
  return {
    async signatures(address, req) {
      const { result, attempts } = await call("signatures", "getTransactionsForAddress", gtfaParams("signatures", address, req));
      const parsed = gtfaSignaturesResultSchema.safeParse(result);
      if (!parsed.success) throw new HeliusError("invalid_response", "Helius signatures result failed validation");
      const { data, paginationToken } = parsed.data;
      return { data, paginationToken, credits: gtfaCredits("signatures", data.length), attempts };
    },
    async full(address, req) {
      const { result, attempts } = await call("full", "getTransactionsForAddress", gtfaParams("full", address, req));
      const parsed = gtfaFullResultSchema.safeParse(result);
      if (!parsed.success) throw new HeliusError("invalid_response", "Helius full result failed validation");
      const { data, paginationToken } = parsed.data;
      return { data, paginationToken, credits: gtfaCredits("full", data.length), attempts };
    },
  };
}

/** Reads accounts (M2-09: Token-2022 mint configs). 1 credit per `getAccountInfo` (Helius standard RPC). */
export interface HeliusAccountReader {
  /** The jsonParsed `result` (`{ context, value }`), unvalidated: the caller parses what it needs. */
  accountInfo(address: string): Promise<{ result: unknown; attempts: number }>;
}

export function createHeliusAccountReader(options: HeliusClientOptions): HeliusAccountReader {
  const call = createRpcCaller(options);
  return { accountInfo: (address) => call("accountInfo", "getAccountInfo", [address, { encoding: "jsonParsed" }]) };
}

/** Reads a wallet's token accounts (M4-02 cleanup plan). 1 credit per `getTokenAccountsByOwner` (Helius standard RPC). */
export function createHeliusTokenAccountReader(options: HeliusClientOptions): TokenAccountCaller {
  const call = createRpcCaller(options);
  return {
    tokenAccountsByOwner: (owner, program) => {
      const { method, params } = tokenAccountsRequest(owner, program);
      return call("tokenAccounts", method, params);
    },
  };
}
