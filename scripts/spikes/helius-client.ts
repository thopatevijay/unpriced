/**
 * Minimal Helius JSON-RPC client for the M0-03 spike recorder (not the product adapter: M1-03 builds
 * that). Every call has a timeout, spacing under the Free 10 RPS limit, backoff with jitter on
 * 429/5xx, and a credit estimate from Helius's published metering.
 *
 * The API key is read from the environment only (`node --env-file=.env …`), used in the fetch URL
 * and nowhere else: recorded URLs are `PUBLIC_URL`, and every error message is scrubbed.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const PUBLIC_URL = "https://mainnet.helius-rpc.com/";
const TIMEOUT_MS = 30_000;
const MIN_SPACING_MS = 125; // 8 RPS, under the Free plan's 10 RPS
const MAX_ATTEMPTS = 5;
const SPEND_LOG = process.env.SPEND_LOG ?? "docs/recon/helius-spend.jsonl";

export type RpcCall = { method: string; params: unknown[] };
export type RpcOutcome = {
  httpStatus: number;
  body: unknown;
  ms: number;
  credits: number;
  headers: Record<string, string>;
};

function apiKey(): string {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set (run with node --env-file=<path to .env>)");
  return key;
}

/** Removes the key from any string that might be printed or stored. */
export function scrub(text: string): string {
  const key = process.env.HELIUS_API_KEY;
  const noKey = key ? text.split(key).join("<redacted>") : text;
  return noKey.replace(/api-key=[^&\s"']+/g, "api-key=<redacted>");
}

/**
 * Credits per Helius metering (helius.dev/docs/billing/credits, read 2026-12-05):
 * gTFA signatures = 10 flat; gTFA full = 10 per 100 returned txs, rounded up, minimum 10;
 * DAS calls (getAsset, getAssetsByOwner, …) = 10; other standard RPC calls = 1; failed responses = 0.
 */
const DAS_METHODS = new Set([
  "getAsset", "getAssetBatch", "getAssetProof", "getAssetProofBatch", "getAssetsByOwner", "getAssetsByGroup",
  "getAssetsByCreator", "getAssetsByAuthority", "searchAssets", "getSignaturesForAsset", "getTokenAccounts",
]);

export function estimateCredits(call: RpcCall, httpStatus: number, body: unknown): number {
  const ok = httpStatus === 200 && typeof body === "object" && body !== null && "result" in body;
  if (!ok) return 0;
  if (DAS_METHODS.has(call.method)) return 10;
  if (call.method !== "getTransactionsForAddress") return 1;
  const cfg = (call.params[1] ?? {}) as { transactionDetails?: string };
  if (cfg.transactionDetails !== "full") return 10;
  const data = (body as { result?: { data?: unknown[] } }).result?.data ?? [];
  return Math.max(10, Math.ceil(data.length / 100) * 10);
}

let lastCallAt = 0;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function space(): Promise<void> {
  const wait = lastCallAt + MIN_SPACING_MS - Date.now();
  if (wait > 0) await pause(wait);
  lastCallAt = Date.now();
}

const KEPT_HEADERS = /^(x-ratelimit|ratelimit|retry-after|x-credits|x-helius|content-type)/i;

/** JSON body, or a short scrubbed text excerpt when the server answers with non-JSON (e.g. a proxy 429). */
function parseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { nonJsonBody: scrub(text.slice(0, 300)) };
  }
}

/** One HTTP attempt, no retry. Used directly by the deliberate 429 burst. */
export async function rpcOnce(call: RpcCall, id: string | number = 1): Promise<RpcOutcome> {
  const started = Date.now();
  try {
    const res = await fetch(`${PUBLIC_URL}?api-key=${apiKey()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: call.method, params: call.params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    const body = parseBody(text);
    // Values only for rate-limit / credit / content-type headers; every other header by name only.
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = KEPT_HEADERS.test(k) ? scrub(v) : "<present>";
    });
    const ms = Date.now() - started;
    const out = { httpStatus: res.status, body, ms, credits: estimateCredits(call, res.status, body), headers };
    logSpend(call, out);
    return out;
  } catch (err) {
    throw new Error(scrub(err instanceof Error ? `${err.message} ${String(err.cause ?? "")}` : String(err)));
  }
}

/** Spaced call with backoff + jitter on 429 / 5xx (1 s doubling, max 30 s, ±25 %). */
export async function rpc(call: RpcCall): Promise<RpcOutcome> {
  for (let attempt = 1; ; attempt++) {
    await space();
    const out = await rpcOnce(call);
    const retryable = out.httpStatus === 429 || out.httpStatus >= 500;
    if (!retryable || attempt >= MAX_ATTEMPTS) return out;
    const base = Math.min(30_000, 1000 * 2 ** (attempt - 1));
    await pause(base * (0.75 + Math.random() * 0.5));
  }
}

function logSpend(call: RpcCall, out: RpcOutcome): void {
  const cfg = (call.params[1] ?? {}) as { transactionDetails?: string };
  const line = {
    at: new Date().toISOString(),
    method: call.method,
    mode: cfg.transactionDetails ?? null,
    httpStatus: out.httpStatus,
    ms: out.ms,
    credits: out.credits,
  };
  mkdirSync(dirname(SPEND_LOG), { recursive: true });
  appendFileSync(SPEND_LOG, `${JSON.stringify(line)}\n`);
}
