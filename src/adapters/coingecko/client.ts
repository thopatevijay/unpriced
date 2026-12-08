// The CoinGecko implementation of the MarketData port (M2-02, ADR 0006): the only door to CoinGecko.
// Every call goes through transport.ts (breaker, scan cap, shared bucket, timeout, retries); every body
// is validated with zod before a value is mapped to a domain type; every response gets a receipt (path,
// params without key, fetched_at, SHA-256 of the body) and the body itself is dropped.
import Coingecko from "@coingecko/coingecko-typescript";
import type { z } from "zod";
import { addCgCacheHits, spendCgCall, upsertReceipt, type AnyDb } from "@/adapters/db";
import { sleepReal } from "@/adapters/http/retry";
import { logger as rootLogger, type Logger } from "@/adapters/logging/logger";
import { MarketError, SchemaMismatch, type MarketData } from "@/core/market/port";
import { buildReceipt, type ReceiptInput } from "@/core/market/receipt";
import { coingeckoBreaker, type Breaker } from "./breaker";
import { readTradePrices } from "./cache";
import { coingeckoBucket, resolveCgRpm, resolveScanMaxCgCalls } from "./limits";
import { keyUsageMethod, marketChartMethod, poolMethod, tokenInfoMethod, tokenPoolsMethod, tokenPricesMethod, tokensMultiMethod } from "./methods-lookup";
import { poolOhlcvMethod } from "./methods-ohlcv";
import { poolTradesRangeMethod, walletTradesMethod } from "./methods-trades";
import { DEFAULT_MAX_ATTEMPTS, DEFAULT_TIMEOUT_MS, execute, scrubberFor, type AttemptInfo, type CallSpec, type TransportDeps } from "./transport";

export interface CoingeckoMarketOptions {
  apiKey: string;
  /** `COINGECKO_BASE_URL`; when unset the SDK's `pro` environment is used. */
  baseUrl?: string | null;
  db: AnyDb;
  /** The scan these calls are for: they count on `scans.cg_calls` against `maxCallsPerScan`. */
  scanId?: string | null;
  maxCallsPerScan?: number;
  rpmLimit?: number;
  fetch?: typeof fetch;
  breaker?: Breaker;
  logger?: Logger;
  timeoutMs?: number;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => Date;
  onAttempt?: (info: AttemptInfo) => void;
}

/** Key, base URL and limits from the environment. Never logs or returns more than it was given. */
export function coingeckoEnv(env: Readonly<Record<string, string | undefined>>): Pick<CoingeckoMarketOptions, "apiKey" | "baseUrl" | "rpmLimit" | "maxCallsPerScan"> {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  if (!apiKey) throw new MarketError("invalid_request", "CoinGecko is not configured: COINGECKO_API_KEY is not set");
  return {
    apiKey,
    baseUrl: env.COINGECKO_BASE_URL?.trim() || null,
    rpmLimit: resolveCgRpm(env.CG_RPM_LIMIT),
    maxCallsPerScan: resolveScanMaxCgCalls(env.SCAN_MAX_CG_CALLS),
  };
}

function createSdk(o: CoingeckoMarketOptions, timeoutMs: number): Coingecko {
  // Passing both `baseURL` and `environment` throws "Ambiguous URL" (M0-04): one or the other.
  const url = o.baseUrl ? { baseURL: o.baseUrl } : { baseURL: null, environment: "pro" as const };
  return new Coingecko({ proAPIKey: o.apiKey, demoAPIKey: null, ...url, maxRetries: 0, timeout: timeoutMs, logLevel: "off", ...(o.fetch ? { fetch: o.fetch } : {}) });
}

function transportDeps(o: CoingeckoMarketOptions): TransportDeps {
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sleep = o.sleep ?? sleepReal;
  const random = o.random ?? Math.random;
  const scanId = o.scanId ?? null;
  const cap = o.maxCallsPerScan ?? resolveScanMaxCgCalls(undefined);
  return {
    sdk: createSdk(o, timeoutMs),
    acquire: coingeckoBucket(o.db, o.rpmLimit ?? resolveCgRpm(undefined), sleep, random),
    breaker: o.breaker ?? coingeckoBreaker,
    budget: scanId ? { scanId, cap, spend: () => spendCgCall(o.db, scanId, cap) } : null,
    log: o.logger ?? rootLogger,
    timeoutMs,
    maxAttempts: o.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    sleep,
    random,
    now: o.now ?? (() => new Date()),
    scrub: scrubberFor(o.apiKey),
    onAttempt: o.onAttempt,
  };
}

export interface Validated<T> {
  data: T;
  receiptId: number;
  fetchedAt: Date;
}

/** What every method needs: run a call, validate its body, store its receipt. */
export interface MethodContext {
  db: AnyDb;
  now: () => Date;
  fetchValid<T>(spec: CallSpec, schema: z.ZodType<T>, meta?: (data: T) => Partial<ReceiptInput>): Promise<Validated<T>>;
  fetchUnreceipted<T>(spec: CallSpec, schema: z.ZodType<T>): Promise<T>;
  /** Counts answers served from the normalised caches on the scan (M4-05); a no-op without a scan. */
  cacheHits(n: number): Promise<void>;
}

function issuePaths(error: z.ZodError): string[] {
  return error.issues.map((i) => i.path.map(String).join(".") || "(root)");
}

function methodContext(o: CoingeckoMarketOptions, deps: TransportDeps): MethodContext {
  async function parse<T>(spec: CallSpec, schema: z.ZodType<T>) {
    const fetched = await execute(deps, spec);
    const base = { endpoint: spec.path, params: spec.params, fetchedAt: fetched.fetchedAt, responseSha256: fetched.sha256 };
    let json: unknown;
    try {
      json = JSON.parse(fetched.text);
    } catch {
      throw new SchemaMismatch(buildReceipt(base), ["(body is not JSON)"]);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new SchemaMismatch(buildReceipt(base), issuePaths(parsed.error));
    return { data: parsed.data, base };
  }
  return {
    db: o.db,
    now: deps.now,
    async fetchValid(spec, schema, meta) {
      const { data, base } = await parse(spec, schema);
      const receiptId = await upsertReceipt(o.db, buildReceipt({ ...base, ...meta?.(data) }));
      return { data, receiptId, fetchedAt: base.fetchedAt };
    },
    async fetchUnreceipted(spec, schema) {
      return (await parse(spec, schema)).data;
    },
    async cacheHits(n) {
      if (o.scanId) await addCgCacheHits(o.db, o.scanId, n);
    },
  };
}

export function createCoingeckoMarket(o: CoingeckoMarketOptions): MarketData {
  const ctx = methodContext(o, transportDeps(o));
  return {
    walletTrades: (wallet, token, from, to) => walletTradesMethod(ctx, wallet, token, from, to),
    poolTradesRange: (pool, from, to) => poolTradesRangeMethod(ctx, pool, from, to),
    tokenPools: (mint, options) => tokenPoolsMethod(ctx, mint, options.includeInactive),
    poolOhlcv: (pool, timeframe, aggregate, beforeTs, limit, token) => poolOhlcvMethod(ctx, { pool, timeframe, aggregate, beforeTs, limit, ...(token ? { token } : {}) }),
    tokenPrices: (mints) => tokenPricesMethod(ctx, mints),
    tokensMulti: (mints) => tokensMultiMethod(ctx, mints),
    pool: (address) => poolMethod(ctx, address),
    tokenInfo: (mint) => tokenInfoMethod(ctx, mint),
    marketChartRange: (coinId, vsCurrency, from, to, interval) => marketChartMethod(ctx, { coinId, vsCurrency, from, to, interval }),
    keyUsage: () => keyUsageMethod(ctx),
    cachedTradePrices: async (signatures) => {
      const hits = await readTradePrices(o.db, signatures);
      await ctx.cacheHits(hits.size);
      return hits;
    },
  };
}
