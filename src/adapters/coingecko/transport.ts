// One CoinGecko HTTP call, done safely (ADR 0006, ADR 0009). Per attempt, in this order: the circuit
// breaker (open → CircuitOpen, no network), the scan's call cap (spent → BudgetExceeded), the shared
// token bucket, then the request with a timeout. 408/429/5xx, timeouts and network errors are retried
// with full-jitter backoff that never undercuts `Retry-After`. The SDK's own retries are off.
// The key travels only in the `x-cg-pro-api-key` header the SDK sets. Logs carry the path (never the
// query), status, duration and scanId; error messages are scrubbed of the key.
import { createHash } from "node:crypto";
import { APIConnectionError, APIConnectionTimeoutError, APIError, type APIPromise, type Coingecko } from "@coingecko/coingecko-typescript";
import type { Logger } from "@/adapters/logging/logger";
import { fullJitterDelayMs, parseRetryAfter } from "@/adapters/http/retry";
import { BudgetExceeded, MarketError } from "@/core/market/port";
import type { ParamValue } from "@/core/market/receipt";
import type { Breaker } from "./breaker";
import { errorEnvelope } from "./schemas";

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_ATTEMPTS = 5;
const BACKOFF = { baseMs: 500, maxMs: 30_000 };

type RequestOptions = { timeout: number; maxRetries: number };

export interface CallSpec {
  /** Request path without host or query (receipts and logs). */
  path: string;
  /** Query parameters as sent (receipts). */
  params: Record<string, ParamValue>;
  send: (sdk: Coingecko, options: RequestOptions) => APIPromise<unknown>;
}

export interface Fetched {
  text: string;
  sha256: string;
  fetchedAt: Date;
}

export interface AttemptInfo {
  path: string;
  attempt: number;
  status: number | null;
  ms: number;
  /** Database time the bucket granted this attempt. */
  grantedAt: Date;
  retryInMs: number | null;
  error: string | null;
}

export interface TransportDeps {
  sdk: Coingecko;
  acquire: () => Promise<Date>;
  breaker: Breaker;
  /** Spends one call of the scan's cap; null when there is no scan context. */
  budget: { scanId: string; cap: number; spend: () => Promise<number | null> } | null;
  log: Logger;
  timeoutMs: number;
  maxAttempts: number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  now: () => Date;
  scrub: (text: string) => string;
  onAttempt?: (info: AttemptInfo) => void;
}

type Outcome =
  | { ok: true; status: number; text: string }
  | { ok: false; status: number | null; error: MarketError; retryable: boolean; tripsBreaker: boolean; retryAfterMs: number | null };

/** Replaces every occurrence of `secret` with `[redacted]`. */
export function scrubberFor(secret: string): (text: string) => string {
  const secrets = [secret, encodeURIComponent(secret)].filter((s) => s.length >= 4);
  return (text) => secrets.reduce((t, s) => t.split(s).join("[redacted]"), text);
}

function classify(err: unknown, path: string, scrub: (t: string) => string, timeoutMs: number): Outcome {
  if (err instanceof APIConnectionTimeoutError) {
    const error = new MarketError("timeout", `CoinGecko ${path}: timed out after ${timeoutMs} ms`);
    return { ok: false, status: null, error, retryable: true, tripsBreaker: false, retryAfterMs: null };
  }
  if (err instanceof APIError && typeof err.status === "number") {
    const status = err.status;
    const env = errorEnvelope.safeParse(err.error);
    const vendor = env.success && "status" in env.data ? env.data.status : null;
    const detail = env.success ? ("status" in env.data ? env.data.status.error_message : env.data.error) : "";
    const message = scrub(`CoinGecko ${path}: HTTP ${status}${vendor ? ` (${vendor.error_code})` : ""} ${detail.slice(0, 200)}`.trim());
    const transient = status === 408 || status === 429 || status >= 500;
    return {
      ok: false,
      status,
      error: new MarketError("http", message, status, vendor?.error_code ?? null),
      retryable: transient,
      tripsBreaker: status === 429 || status >= 500,
      retryAfterMs: parseRetryAfter(err.headers?.get("retry-after")),
    };
  }
  const name = err instanceof Error ? err.name : "unknown";
  const cause = err instanceof APIConnectionError ? "connection error" : name;
  const error = new MarketError("network", scrub(`CoinGecko ${path}: request failed (${cause})`));
  return { ok: false, status: null, error, retryable: true, tripsBreaker: false, retryAfterMs: null };
}

async function attemptOnce(deps: TransportDeps, spec: CallSpec): Promise<Outcome> {
  try {
    const res = await spec.send(deps.sdk, { timeout: deps.timeoutMs, maxRetries: 0 }).asResponse();
    return { ok: true, status: res.status, text: await res.text() };
  } catch (err) {
    return classify(err, spec.path, deps.scrub, deps.timeoutMs);
  }
}

async function spendBudget(budget: NonNullable<TransportDeps["budget"]>): Promise<void> {
  if ((await budget.spend()) === null) throw new BudgetExceeded(budget.scanId, budget.cap);
}

/** Runs `spec` to a 2xx body, or throws a MarketError (CircuitOpen, BudgetExceeded, http, timeout, network). */
export async function execute(deps: TransportDeps, spec: CallSpec): Promise<Fetched> {
  const scanId = deps.budget?.scanId ?? null;
  for (let attempt = 1; ; attempt++) {
    deps.breaker.check();
    if (deps.budget) await spendBudget(deps.budget);
    const grantedAt = await deps.acquire();
    const started = Date.now();
    const out = await attemptOnce(deps, spec);
    const ms = Date.now() - started;
    if (out.ok) {
      deps.breaker.success();
      deps.onAttempt?.({ path: spec.path, attempt, status: out.status, ms, grantedAt, retryInMs: null, error: null });
      deps.log.info({ scanId, path: spec.path, status: out.status, ms, attempt }, "coingecko call");
      return { text: out.text, sha256: createHash("sha256").update(out.text).digest("hex"), fetchedAt: deps.now() };
    }
    if (out.tripsBreaker) deps.breaker.failure();
    else if (out.status !== null) deps.breaker.success();
    const willRetry = out.retryable && attempt < deps.maxAttempts;
    const retryInMs = willRetry ? fullJitterDelayMs(attempt, out.retryAfterMs, deps.random, BACKOFF) : null;
    deps.onAttempt?.({ path: spec.path, attempt, status: out.status, ms, grantedAt, retryInMs, error: out.error.message });
    deps.log.warn({ scanId, path: spec.path, status: out.status, ms, attempt, retryInMs, err: out.error.message }, "coingecko call failed");
    if (retryInMs === null) throw out.error;
    await deps.sleep(retryInMs);
  }
}
