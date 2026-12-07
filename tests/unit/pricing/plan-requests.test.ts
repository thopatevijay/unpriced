// M2-06 AC1: the request planner asks CoinGecko only for windows the ledger needs. Pure; the events are domain
// inputs (shapes of the normaliser's output), no response bodies.
import { describe, expect, it } from "vitest";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import { MAX_TRADE_WINDOW_MS } from "@/core/market/port";
import {
  mergeTradeWindows,
  ohlcvRequest,
  planRequests,
  tokenPoolsKey,
  type DoneRequest,
  type MarketRequest,
  type PlanInput,
} from "@/core/pricing/plan-requests";
import { CANONICAL_SOL_USDC_POOL, SOL_MINT, USDC_MINT } from "@/core/pricing/reference-assets";
import type { PoolEvidence } from "@/core/pricing/types";

const WALLET = "2GvBC7uptrGdbPbdN2ssN1h8owucHJnGiDQ7LnaCWcXP";
const MINT_X = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const POOL = "8tDnEXu9zHjbBWsYNBvkxkSzQaKdcvbNVYhNdn5kGPGP";
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1, 12, 0, 0); // after the pool-trades floor (2026-05-01)

const leg = (n: number, mint: string, direction: Leg["direction"], role: Leg["role"] = "trade"): Leg => ({
  n, mint, rawAmount: "1000000", decimals: 6, direction, uiMultiplier: null, role,
});

let sig = 0;
function event(kind: WalletEvent["kind"], at: number, legs: Leg[]): WalletEvent {
  sig += 1;
  return { signature: `sig${sig}`, ixIndex: 0, slot: 400_000_000 + sig, blockTime: new Date(at), kind, notes: null, legs };
}
const swap = (at: number) => event("swap", at, [leg(0, SOL_MINT, "out"), leg(1, MINT_X, "in")]);
const transferIn = (at: number) => event("transfer_in", at, [leg(0, MINT_X, "in")]);

const pool: PoolEvidence = {
  address: POOL, dex: "raydium", createdAt: new Date(Date.UTC(2025, 0, 1)), reserveUsd: "2000000", lastTradeAt: null,
  baseToken: MINT_X, quoteToken: USDC_MINT, receiptId: 1,
};

function input(events: WalletEvent[], extra: Partial<PlanInput> = {}): PlanInput {
  return { wallet: WALLET, events, done: [], evidenceFor: () => ({}), poolsOf: () => undefined, ...extra };
}
const done = (requests: readonly MarketRequest[]): DoneRequest[] => requests.map((request) => ({ request, ok: true }));
const sec = (ms: number): number => ms / 1000;

describe("planRequests (M2-06)", () => {
  it("a wallet with swaps over 3 months requests exactly the windows that contain swaps, never an empty window", () => {
    const swapDays = [0, 5, 40, 41, 85];
    const events = [...swapDays.map((d) => swap(T0 + d * DAY)), transferIn(T0 + 20 * DAY), transferIn(T0 + 60 * DAY)];
    const plan = planRequests(input(events));
    expect(plan.stage).toBe("wallet_trades");
    const windows = plan.requests.map((r) => (r.kind === "wallet_trades" ? r : null)).filter((r) => r !== null);
    expect(windows).toHaveLength(plan.requests.length);
    expect(windows.map((w) => [w.from, w.to])).toEqual([
      [sec(T0), sec(T0 + 5 * DAY) + 1],
      [sec(T0 + 40 * DAY), sec(T0 + 41 * DAY) + 1],
      [sec(T0 + 85 * DAY), sec(T0 + 85 * DAY) + 1],
    ]);
    for (const w of windows) {
      expect((w.to - w.from) * 1000).toBeLessThanOrEqual(MAX_TRADE_WINDOW_MS);
      expect(swapDays.some((d) => sec(T0 + d * DAY) >= w.from && sec(T0 + d * DAY) < w.to)).toBe(true);
    }
    // Answered windows are not asked again.
    expect(planRequests(input(events, { done: done(plan.requests) })).requests.some((r) => r.kind === "wallet_trades")).toBe(false);
  });

  it("swaps with a cached trade price need no wallet window", () => {
    const s = swap(T0);
    expect(planRequests(input([s], { cachedSignatures: new Set([s.signature]) })).requests.some((r) => r.kind === "wallet_trades")).toBe(false);
  });

  it("overlapping ±1 min windows on one pool merge into one request", () => {
    const t = sec(T0);
    expect(mergeTradeWindows(POOL, [t, t + 30, t + 100]).map((r) => [r.from, r.to])).toEqual([[t - 60, t + 160]]);
    expect(mergeTradeWindows(POOL, [t, t + 500])).toHaveLength(2);
    // Through the planner: two transfers 30 s apart, pools known → one pool-trades request on the pool.
    const events = [transferIn(T0), transferIn(T0 + 30_000)];
    const plan = planRequests(input(events, { done: done([{ kind: "token_pools", key: tokenPoolsKey(MINT_X), mint: MINT_X }]), poolsOf: () => [pool] }));
    const trades = plan.requests.filter((r) => r.kind === "pool_trades");
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ pool: POOL, from: t - 60, to: t + 90 });
  });

  it("cached candles produce 0 requests", () => {
    // After the canonical pool's first candle (ADR 0015: before it, a SOL leg asks only for the coin chart).
    const events = [event("transfer_out", T0, [leg(0, SOL_MINT, "out")])];
    const first = planRequests(input(events));
    const want = ohlcvRequest(CANONICAL_SOL_USDC_POOL, "hour", sec(T0));
    expect(first.requests).toEqual([want]);
    const cached = planRequests(input(events, { cached: new Set([want.key]) }));
    expect(cached.requests).toEqual([]);
    expect(cached.fromCache).toEqual([want]);
  });

  it("a wallet with no swaps requests no wallet trades", () => {
    const events = [transferIn(T0), event("fee", T0 + DAY, [leg(0, SOL_MINT, "out", "fee")])];
    const plan = planRequests(input(events));
    expect(plan.requests.length).toBeGreaterThan(0);
    expect(plan.requests.some((r) => r.kind === "wallet_trades")).toBe(false);
  });

  it("candles come after pool trades, pool by pool and rung by rung; token prices come last", () => {
    const events = [transferIn(T0)];
    const pools = done([{ kind: "token_pools", key: tokenPoolsKey(MINT_X), mint: MINT_X }]);
    const base = { poolsOf: () => [pool] as PoolEvidence[] };
    const trades = planRequests(input(events, { ...base, done: pools })).requests;
    expect(trades.map((r) => r.kind)).toEqual(["pool_trades"]);
    let all = [...pools, ...done(trades)];
    for (const tf of ["second", "minute", "hour"] as const) {
      const next = planRequests(input(events, { ...base, done: all })).requests;
      expect(next).toEqual([ohlcvRequest(POOL, tf, sec(T0))]);
      all = [...all, ...done(next)];
    }
    const prices = planRequests(input(events, { ...base, done: all }));
    expect(prices.stage).toBe("token_prices");
    expect(prices.requests).toMatchObject([{ kind: "token_prices", mints: [MINT_X] }]);
    const finished = planRequests(input(events, { ...base, done: [...all, ...done(prices.requests)] }));
    expect(finished.stage).toBe("done");
    expect(finished.waiting.size).toBe(0);
  });

  it("a failed request is not retried, and its event is waiting (its legs end as budget)", () => {
    const events = [transferIn(T0)];
    const failed: DoneRequest[] = [{ request: { kind: "token_pools", key: tokenPoolsKey(MINT_X), mint: MINT_X }, ok: false }];
    const plan = planRequests(input(events, { done: failed, poolsOf: () => [] }));
    expect(plan.requests.some((r) => r.kind === "token_pools")).toBe(false);
    expect(plan.waiting.has(`${events[0]!.signature}:0`)).toBe(true);
  });
});
