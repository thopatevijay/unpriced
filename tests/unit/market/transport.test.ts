// AC 4: Retry-After is honoured and five consecutive 503s open the circuit breaker, after which a call
// fails with CircuitOpen and makes no network attempt. Runs the real SDK over a replayed fetch.
import { Writable } from "node:stream";
import Coingecko from "@coingecko/coingecko-typescript";
import { describe, expect, it } from "vitest";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { execute, scrubberFor, type CallSpec, type TransportDeps } from "@/adapters/coingecko/transport";
import { createLogger } from "@/adapters/logging/logger";
import { fullJitterDelayMs } from "@/adapters/http/retry";
import { BudgetExceeded, CircuitOpen, isMarketError, MarketError } from "@/core/market/port";
import { fixture, replay, status } from "../../helpers/coingecko-replay";
import { CG_FIXTURES_ABSENT, hasCgFixtures } from "../../helpers/cg-fixtures";

const KEY = "CG-unit-sentinel-key-000";
const BASE = "https://pro-api.coingecko.com/api/v3";
const keySpec: CallSpec = { path: "/key", params: {}, send: (sdk, opts) => sdk.key.get(opts) };

function deps(fetch: typeof globalThis.fetch, over: Partial<TransportDeps> = {}): TransportDeps & { lines: string[] } {
  const lines: string[] = [];
  const sink = new Writable({ write: (c: Buffer, _e, done) => (lines.push(c.toString()), done()) });
  return {
    sdk: new Coingecko({ proAPIKey: KEY, demoAPIKey: null, baseURL: BASE, maxRetries: 0, logLevel: "off", fetch }),
    acquire: async () => new Date(),
    breaker: createBreaker(),
    budget: null,
    log: createLogger({ level: "info", destination: sink }),
    timeoutMs: 5_000,
    maxAttempts: 5,
    sleep: async () => {},
    random: () => 0.5,
    now: () => new Date(),
    scrub: scrubberFor(KEY),
    lines,
    ...over,
  };
}

describe("retries", () => {
  it("a 429 with Retry-After: 2 delays the retry by at least 2 s (wall clock)", async ({ skip }) => {
    skip(!hasCgFixtures, CG_FIXTURES_ABSENT);
    const r = replay(status(429, "/key", { "retry-after": "2" }), fixture("key/key.json"));
    const d = deps(r.fetch, { sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), random: () => 0 });
    const started = performance.now();
    const out = await execute(d, keySpec);
    const elapsed = performance.now() - started;
    expect(r.requests).toHaveLength(2);
    expect(elapsed).toBeGreaterThanOrEqual(2000);
    expect(JSON.parse(out.text).plan).toBeDefined();
  }, 10_000);

  it("full jitter stays within [0, base·2^(n-1)] and never undercuts Retry-After", () => {
    const cfg = { baseMs: 500, maxMs: 30_000 };
    expect(fullJitterDelayMs(3, null, () => 0, cfg)).toBe(0);
    expect(fullJitterDelayMs(3, null, () => 0.999999, cfg)).toBe(2000);
    expect(fullJitterDelayMs(20, null, () => 1, cfg)).toBe(30_000);
    expect(fullJitterDelayMs(1, 2000, () => 0, cfg)).toBe(2000);
  });

  it("a 4xx is not retried and surfaces CoinGecko's error code (401 / 10005 plan-restricted)", async ({ skip }) => {
    skip(!hasCgFixtures, CG_FIXTURES_ABSENT);
    const r = replay(fixture("errors/plan-restricted-interval-5m.json"));
    const spec: CallSpec = { path: "/coins/solana/market_chart/range", params: {}, send: (sdk, o) => sdk.coins.marketChart.getRange("solana", { vs_currency: "usd", from: "1", to: "2" }, o) };
    const err = await execute(deps(r.fetch), spec).catch((e: unknown) => e);
    expect(r.requests).toHaveLength(1);
    expect(isMarketError(err, "http")).toBe(true);
    expect(err).toMatchObject({ httpStatus: 401, vendorCode: 10005 });
  });
});

describe("circuit breaker", () => {
  it("five consecutive 503s open it; the next call is CircuitOpen with no network attempt", async () => {
    const r = replay(status(503, "/key"));
    const d = deps(r.fetch, { maxAttempts: 10 });
    const first = await execute(d, keySpec).catch((e: unknown) => e);
    expect(r.requests).toHaveLength(5);
    expect(first).toBeInstanceOf(CircuitOpen);
    const second = await execute(d, keySpec).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(CircuitOpen);
    expect(isMarketError(second, "circuit_open")).toBe(true);
    expect(r.requests).toHaveLength(5);
  });

  it("re-closes after a successful trial once the cooldown has passed", async () => {
    let t = 0;
    const breaker = createBreaker({ threshold: 2, cooldownMs: 1000, now: () => t });
    breaker.failure();
    breaker.failure();
    expect(() => breaker.check()).toThrow(CircuitOpen);
    t = 1000;
    expect(() => breaker.check()).not.toThrow(); // the trial
    expect(() => breaker.check()).toThrow(CircuitOpen); // only one trial per window
    breaker.success();
    expect(breaker.isOpen()).toBe(false);
  });

  it("a 4xx does not count towards opening it", async ({ skip }) => {
    skip(!hasCgFixtures, CG_FIXTURES_ABSENT);
    const r = replay(fixture("errors/404-unknown-pool.json"));
    const d = deps(r.fetch);
    for (let i = 0; i < 6; i++) await execute(d, unknownPoolSpec).catch(() => undefined);
    expect(d.breaker.isOpen()).toBe(false);
  });
});

const UNKNOWN_POOL = "11111111111111111111111111111112";
const unknownPoolSpec: CallSpec = {
  path: `/onchain/networks/solana/pools/${UNKNOWN_POOL}/trades/range`,
  params: {},
  send: (sdk, o) => sdk.onchain.networks.pools.trades.getRange(UNKNOWN_POOL, { network: "solana", from: "1796000000", to: "1796000600" }, o),
};

describe("budget and key hygiene", () => {
  it("a spent scan cap throws BudgetExceeded before any network attempt", async ({ skip }) => {
    skip(!hasCgFixtures, CG_FIXTURES_ABSENT);
    const r = replay(fixture("key/key.json"));
    const d = deps(r.fetch, { budget: { scanId: "scan1", cap: 3, spend: async () => null } });
    const err = await execute(d, keySpec).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetExceeded);
    expect(r.requests).toHaveLength(0);
  });

  it("the key goes only in the x-cg-pro-api-key header, never in a URL, log line or error", async ({ skip }) => {
    skip(!hasCgFixtures, CG_FIXTURES_ABSENT);
    const r = replay(fixture("errors/401-bad-key.json"));
    const d = deps(r.fetch);
    const err = await execute(d, keySpec).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MarketError);
    expect(r.requests[0]?.headers.get("x-cg-pro-api-key")).toBe(KEY);
    expect(r.requests[0]?.url.toString()).not.toContain(KEY);
    expect(r.requests[0]?.url.search).toBe("");
    expect(d.lines.join("")).not.toContain(KEY);
    expect(JSON.stringify(err) + String((err as Error).message)).not.toContain(KEY);
    expect(d.lines.join("")).toContain('"path":"/key"');
  });

  it("scrubs the key from any text", () => {
    expect(scrubberFor(KEY)(`failed for ${KEY}`)).toBe("failed for [redacted]");
  });
});
