// The upstream half of /api/rpc (M4-01): forwards ONE allowlisted JSON-RPC call to the server-side RPC URL
// (it carries the Helius key) and hands back the body unchanged. Every attempt takes a token from the shared
// Helius bucket first, has a timeout, and retries 429 / 5xx / network errors with full-jitter backoff that
// honours `Retry-After`. Failures come back as a code only: the URL, the key and the upstream body never
// leave this module.
import { fullJitterDelayMs, parseRetryAfter, sleepReal } from "@/adapters/http/retry";
import type { ForwardCall } from "@/core/rpc/proxy-request";

export const RPC_UPSTREAM_TIMEOUT_MS = 10_000;
export const RPC_UPSTREAM_MAX_ATTEMPTS = 3;
const BACKOFF = { baseMs: 250, maxMs: 2_000 };

/** A token from the shared bucket, or how long until one is back. */
export type Acquire = () => Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>;

export interface RpcUpstreamOptions {
  /** Key-bearing RPC URL. Never logged or returned. */
  rpcUrl: string;
  acquire: Acquire;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export type UpstreamResult =
  | { ok: true; body: string; attempts: number }
  | { ok: false; code: "rate_limited"; retryAfterSeconds: number; attempts: number }
  | { ok: false; code: "upstream_timeout" | "upstream_error"; httpStatus: number | null; attempts: number };

type Attempt =
  | { kind: "ok"; body: string }
  | { kind: "retry"; code: "upstream_timeout" | "upstream_error"; httpStatus: number | null; retryAfterMs: number | null }
  | { kind: "fail"; httpStatus: number | null };

/** Every piece of the URL that could identify the key: the URL itself, its query values and password. */
function secretsOf(rpcUrl: string): string[] {
  const out = [rpcUrl];
  try {
    const u = new URL(rpcUrl);
    u.searchParams.forEach((v) => v && out.push(v, encodeURIComponent(v)));
    if (u.password) out.push(u.password);
  } catch {
    // not a URL: the whole string is the only secret
  }
  return out.filter((s) => s.length >= 8);
}

export function createRpcUpstream(options: RpcUpstreamOptions) {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? RPC_UPSTREAM_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? RPC_UPSTREAM_MAX_ATTEMPTS;
  const sleep = options.sleep ?? sleepReal;
  const random = options.random ?? Math.random;
  const secrets = secretsOf(options.rpcUrl);

  async function attemptOnce(payload: string): Promise<Attempt> {
    let res: Response;
    let text: string;
    try {
      res = await doFetch(options.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: payload, signal: AbortSignal.timeout(timeoutMs) });
      text = await res.text();
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      return { kind: "retry", code: timedOut ? "upstream_timeout" : "upstream_error", httpStatus: null, retryAfterMs: null };
    }
    if (res.status === 429 || res.status >= 500) {
      return { kind: "retry", code: "upstream_error", httpStatus: res.status, retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) };
    }
    if (res.status !== 200) return { kind: "fail", httpStatus: res.status };
    // Pass-through is for JSON-RPC bodies only, and never one that echoes the key.
    try {
      JSON.parse(text);
    } catch {
      return { kind: "fail", httpStatus: res.status };
    }
    if (secrets.some((s) => text.includes(s))) return { kind: "fail", httpStatus: res.status };
    return { kind: "ok", body: text };
  }

  return async function forward(call: ForwardCall): Promise<UpstreamResult> {
    const payload = JSON.stringify({ jsonrpc: "2.0", id: call.id, method: call.method, params: call.params });
    for (let attempt = 1; ; attempt++) {
      const token = await options.acquire();
      if (!token.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: token.retryAfterSeconds, attempts: attempt - 1 };
      const out = await attemptOnce(payload);
      if (out.kind === "ok") return { ok: true, body: out.body, attempts: attempt };
      if (out.kind === "fail") return { ok: false, code: "upstream_error", httpStatus: out.httpStatus, attempts: attempt };
      if (attempt >= maxAttempts) return { ok: false, code: out.code, httpStatus: out.httpStatus, attempts: attempt };
      // A request is waiting: a long upstream `Retry-After` is capped, not honoured in full.
      const retryAfterMs = out.retryAfterMs === null ? null : Math.min(out.retryAfterMs, BACKOFF.maxMs);
      await sleep(fullJitterDelayMs(attempt, retryAfterMs, random, BACKOFF));
    }
  };
}

export type RpcForward = ReturnType<typeof createRpcUpstream>;
