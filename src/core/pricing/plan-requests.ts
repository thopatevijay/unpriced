// Ledger-driven CoinGecko request planning (M2-06, ADR 0006). Pure: given the scan's events, the requests
// already made and the evidence they returned, it says which requests to make next, and only for legs the
// tier chain has not priced yet. Stages, strictly in order (a stage starts once the one before has nothing left):
//   1. wallet trades: 30-day windows that contain swaps (never an empty window), matched later by signature.
//      No `token` filter: measured 2026-12-07, it drops the hops of a route that do not touch the token, and
//      own_fill needs the reference mint's hop; the windows are already cut to [first swap, last swap].
//   2. SOL legs: the canonical SOL/USDC candle ladder (a swap's SOL leg second → minute → hour, others hour);
//      then, still unpriced or before May 2026, SOL's hourly coin chart (ADR 0015);
//      USDC/USDT legs: CoinGecko's hourly coin chart on a 90-day grid (ADR 0014). Their pools are never fetched;
//   3. other mints: their pools;
//   4. pool trades ±60 s around the leg on its first pools (after CoinGecko's trades floor), merged per pool;
//   5. pool candles of the first pools whose base token is the mint, second → minute → hour, pool by pool;
//   6. last, batched token prices for the mints still unpriced (inactive_source).
// Every request key is stable (candles on a fixed grid; trade windows from the evidence before stage 4), so a
// resumed step re-plans the same requests and skips those already made. Cached answers come back apart
// (`fromCache`): they cost 0 calls.
import type { WalletEvent, Leg } from "../ledger/types";
import { MAX_TRADE_WINDOW_MS } from "../market/port";
import { assignPrice } from "./engine";
import { orderPools } from "./pool-choice";
import { CANONICAL_SOL_USDC_POOL, SOL_MINT } from "./reference-assets";
import { COIN_REFERENCE_IDS, isStableMint, SOL_CANDLE_FLOOR_MS, STABLE_MAX_AGE_MS } from "./stable-reference";
import { POOL_TRADES_FLOOR_MS, SAME_BLOCK_WINDOW_MS } from "./same-block";
import type { PoolEvidence, PricingEvidence } from "./types";

/** Pools tried per unpriced leg (M2-08: the measured 90.32% coverage needs the first 5; 2 gave 89.88%). */
export const POOLS_PER_LEG = 5;
/** Candles per OHLCV request; requests sit on a fixed grid of this many candles, so keys are stable. */
export const OHLCV_LIMIT = 1000;
/** Mints per token-price call (the endpoint takes up to 100 addresses). */
export const TOKEN_PRICE_BATCH = 100;

export type CandleRung = "second" | "minute" | "hour";
export const RUNG_SECONDS: Readonly<Record<CandleRung, number>> = { second: 1, minute: 60, hour: 3_600 };
const LADDER: readonly CandleRung[] = ["second", "minute", "hour"];

/** Times are unix seconds. Every request has a stable `key`: the same need always plans the same request. */
export type MarketRequest =
  | { kind: "wallet_trades"; key: string; wallet: string; from: number; to: number }
  | { kind: "token_pools"; key: string; mint: string }
  | { kind: "ohlcv"; key: string; pool: string; timeframe: CandleRung; beforeTs: number; limit: number }
  | { kind: "pool_trades"; key: string; pool: string; from: number; to: number }
  | { kind: "token_prices"; key: string; mints: string[] }
  | { kind: "coin_chart"; key: string; mint: string; coinId: string; from: number; to: number };

/** A request already made: `ok` false when it failed (it is not retried, and its legs end as `budget`). */
export interface DoneRequest {
  request: MarketRequest;
  ok: boolean;
}

export interface PlanInput {
  wallet: string;
  events: readonly WalletEvent[];
  done: readonly DoneRequest[];
  /** Keys of requests the cache answers at 0 calls (OHLCV windows cached as immutable). */
  cached?: ReadonlySet<string>;
  /** Signatures with a cached trade price (single-hop, immutable): their swaps need no wallet window. */
  cachedSignatures?: ReadonlySet<string>;
  /** The evidence gathered so far for one event. */
  evidenceFor: (event: WalletEvent) => PricingEvidence;
  /** A mint's pools once fetched (empty when CoinGecko had none); undefined before. */
  poolsOf: (mint: string) => readonly PoolEvidence[] | undefined;
}

export interface Plan {
  stage: "wallet_trades" | "reference" | "pools" | "trades" | "candles" | "token_prices" | "done";
  /** Requests that cost calls. */
  requests: MarketRequest[];
  /** Requests the cache answers (0 calls). */
  fromCache: MarketRequest[];
  /** Events (`signature:ixIndex`) with evidence still missing or failed: if fetching stops now, their unpriced legs are `budget`. */
  waiting: Set<string>;
}

const SECOND = 1000;
const unix = (d: Date): number => { const ms = d.getTime(); return (ms - (((ms % SECOND) + SECOND) % SECOND)) / SECOND; };
export const eventKey = (e: Pick<WalletEvent, "signature" | "ixIndex">): string => `${e.signature}:${e.ixIndex}`;

export const walletTradesKey = (from: number, to: number): string => `wt:${from}:${to}`;
export const tokenPoolsKey = (mint: string): string => `tp:${mint}`;
export const ohlcvKey = (pool: string, tf: CandleRung, beforeTs: number): string => `ohlcv:${pool}:${tf}:${beforeTs}:${OHLCV_LIMIT}`;
export const poolTradesKey = (pool: string, from: number, to: number): string => `pt:${pool}:${from}:${to}`;
export const coinChartKey = (coinId: string, from: number, to: number): string => `cc:${coinId}:${from}:${to}`;

/** Grid cell of a stablecoin chart request: 90 days (hourly `market_chart/range` serves at most 100). */
export const COIN_CHART_CELL_SECONDS = 90 * 86_400;

/**
 * The grid request whose hourly points price a USDC/USDT (ADR 0014) or SOL (ADR 0015) leg at `t`: its 90-day cell, starting 2 h early so the
 * last point before the cell's first hours is in it too (a point applies up to STABLE_MAX_AGE_MS after its time).
 */
export function coinChartRequest(mint: string, t: number): MarketRequest & { kind: "coin_chart" } {
  const coinId = COIN_REFERENCE_IDS[mint] ?? "";
  const start = t - (t % COIN_CHART_CELL_SECONDS);
  const from = start - STABLE_MAX_AGE_MS / SECOND;
  const to = start + COIN_CHART_CELL_SECONDS;
  return { kind: "coin_chart", key: coinChartKey(coinId, from, to), mint, coinId, from, to };
}

/** FNV-1a (32-bit) in hex: a short, stable key for a batch of mints. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    // × the FNV prime 0x01000193 (2^24 + 2^8 + 0x93), in 32-bit integer shifts.
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
export const tokenPricesKey = (mints: readonly string[]): string => `px:${mints.length}:${fnv1a(mints.join(","))}`;

/** The grid request whose candles contain `t` for this rung: beforeTs = end of its cell of OHLCV_LIMIT candles. */
export function ohlcvRequest(pool: string, tf: CandleRung, t: number): MarketRequest & { kind: "ohlcv" } {
  // A request returns the OHLCV_LIMIT candles up to the one containing beforeTs, so a cell of one less is always covered.
  const cell = RUNG_SECONDS[tf] * (OHLCV_LIMIT - 1);
  const beforeTs = t - (t % cell) + cell;
  return { kind: "ohlcv", key: ohlcvKey(pool, tf, beforeTs), pool, timeframe: tf, beforeTs, limit: OHLCV_LIMIT };
}

/** Greedy windows of at most 30 days, each from its first to its last time: never an empty window. */
export function planWindows(times: readonly number[], spanSeconds: number): { from: number; to: number }[] {
  const sorted = [...new Set(times)].sort((a, b) => a - b);
  const out: { from: number; to: number }[] = [];
  for (const t of sorted) {
    const last = out[out.length - 1];
    if (last && t - last.from < spanSeconds) last.to = t + 1;
    else out.push({ from: t, to: t + 1 });
  }
  return out;
}

/** Merges ±60 s windows around `times` on one pool; overlapping windows become one request (≤ 30 days). */
export function mergeTradeWindows(pool: string, times: readonly number[]): (MarketRequest & { kind: "pool_trades" })[] {
  const w = SAME_BLOCK_WINDOW_MS / SECOND;
  const max = MAX_TRADE_WINDOW_MS / SECOND;
  const out: (MarketRequest & { kind: "pool_trades" })[] = [];
  for (const t of [...new Set(times)].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && t - w <= last.to && t + w - last.from <= max) last.to = t + w;
    else out.push({ kind: "pool_trades", key: "", pool, from: t - w, to: t + w });
  }
  return out.map((r) => ({ ...r, key: poolTradesKey(pool, r.from, r.to) }));
}

/** Legs no tier priced and more evidence could price (not multi_asset, spam or scaled). */
function unpricedLegs(event: WalletEvent, evidence: PricingEvidence): Leg[] {
  const priced = assignPrice(event, event.legs, evidence);
  return priced
    .filter((p) => p.assignment.tier === "needs_review" && !["multi_asset", "spam_excluded", "scaled_token"].includes(p.assignment.reason))
    .map((p) => event.legs.find((l) => l.n === p.n))
    .filter((l): l is Leg => l !== undefined);
}

class Needs {
  readonly byKey = new Map<string, MarketRequest>();
  readonly trades = new Map<string, { t: number; event: string }[]>();
  readonly prices = new Set<string>();
  readonly waiting = new Set<string>();
  add(r: MarketRequest, event: WalletEvent): void {
    this.byKey.set(r.key, r);
    this.waiting.add(eventKey(event));
  }
}

class Done {
  readonly status = new Map<string, boolean>();
  readonly walletWindows: { from: number; to: number }[] = [];
  readonly pricedMints = new Map<string, boolean>();
  constructor(done: readonly DoneRequest[]) {
    for (const { request: r, ok } of done) {
      this.status.set(r.key, ok);
      if (r.kind === "wallet_trades") this.walletWindows.push(r);
      if (r.kind === "token_prices") for (const m of r.mints) this.pricedMints.set(m, ok);
    }
  }
  /** undefined: not made; true: answered; false: failed. */
  has(key: string): boolean | undefined {
    return this.status.get(key);
  }
}

/** Walks a ladder of candle requests: the first one not made yet is needed; a failed one marks the event waiting. */
function ladderNeed(steps: readonly (MarketRequest & { kind: "ohlcv" })[], done: Done, needs: Needs, event: WalletEvent): void {
  for (const r of steps) {
    const state = done.has(r.key);
    if (state === undefined) return needs.add(r, event);
    if (state === false) needs.waiting.add(eventKey(event));
  }
}

/**
 * A SOL leg: the canonical SOL/USDC candle ladder, then (ADR 0015) SOL's hourly coin chart once the ladder is walked
 * and the leg is still unpriced. Before SOL_CANDLE_FLOOR_MS the pool has no candles: only the coin chart is asked.
 */
function solNeed(event: WalletEvent, leg: Leg, done: Done, needs: Needs): void {
  const t = unix(event.blockTime);
  if (event.blockTime.getTime() < SOL_CANDLE_FLOOR_MS) return coinNeed(event, leg, done, needs);
  // A swap's SOL leg feeds own_fill_candle_ref (second, minute); other SOL legs take the hour candle (one call per ~41 days).
  const rungs: CandleRung[] = event.kind === "swap" && leg.role === "trade" ? [...LADDER] : ["hour"];
  const steps = rungs.map((tf) => ohlcvRequest(CANONICAL_SOL_USDC_POOL, tf, t));
  ladderNeed(steps, done, needs, event);
  if (steps.every((r) => done.has(r.key) !== undefined)) coinNeed(event, leg, done, needs);
}

/** A USDC/USDT (ADR 0014) or SOL (ADR 0015) leg: CoinGecko's hourly coin chart for its 90-day cell; a failed one marks the event waiting. */
function coinNeed(event: WalletEvent, leg: Leg, done: Done, needs: Needs): void {
  const r = coinChartRequest(leg.mint, unix(event.blockTime));
  const state = done.has(r.key);
  if (state === undefined) needs.add(r, event);
  else if (state === false) needs.waiting.add(eventKey(event));
}

/** The pools stage: a token leg nothing else priced needs its mint's pools. */
function poolsNeed(event: WalletEvent, leg: Leg, input: PlanInput, done: Done, needs: Needs): void {
  const state = done.has(tokenPoolsKey(leg.mint));
  if (state === undefined || input.poolsOf(leg.mint) === undefined) needs.add({ kind: "token_pools", key: tokenPoolsKey(leg.mint), mint: leg.mint }, event);
  else if (state === false) needs.waiting.add(eventKey(event));
}

/** The trades stage: ±60 s around the leg on its first pools (either side of the pair), after the trades floor. */
function tradesNeed(event: WalletEvent, leg: Leg, input: PlanInput, needs: Needs): void {
  if (event.blockTime.getTime() < POOL_TRADES_FLOOR_MS) return;
  const pools = input.poolsOf(leg.mint) ?? [];
  for (const p of orderPools(leg.mint, event.blockTime, pools, { needBase: false }).ordered.slice(0, POOLS_PER_LEG)) {
    needs.trades.set(p.address, [...(needs.trades.get(p.address) ?? []), { t: unix(event.blockTime), event: eventKey(event) }]);
  }
}

/** The candles stage: the first pools whose base token is the mint, second → minute → hour, pool by pool. */
function candlesNeed(event: WalletEvent, leg: Leg, input: PlanInput, done: Done, needs: Needs): void {
  const t = unix(event.blockTime);
  const steps = orderPools(leg.mint, event.blockTime, input.poolsOf(leg.mint) ?? [], { needBase: true })
    .ordered.slice(0, POOLS_PER_LEG)
    .flatMap((p) => LADDER.map((tf) => ohlcvRequest(p.address, tf, t)));
  ladderNeed(steps, done, needs, event);
  // Asked for only once no stage has requests left: by then every ladder is walked to its end.
  needs.prices.add(leg.mint);
}

type LegStage = "reference" | "pools" | "trades" | "candles";

/**
 * What the trades stage may look at: the evidence of the stages before it. Its windows then depend only on
 * evidence that is complete when it starts, so a re-planned (resumed) round asks for exactly the same windows.
 */
const beforeTrades = (e: PricingEvidence): PricingEvidence => ({ ...e, poolTrades: [], poolCandles: [], tokenCandles: {}, tokenPrices: {} });

function stageNeeds(stage: LegStage, events: readonly WalletEvent[], input: PlanInput, done: Done): Needs {
  const needs = new Needs();
  for (const event of events) {
    const evidence = input.evidenceFor(event);
    for (const leg of unpricedLegs(event, stage === "trades" ? beforeTrades(evidence) : evidence)) {
      if (leg.mint === SOL_MINT) {
        if (stage === "reference") solNeed(event, leg, done, needs);
      } else if (isStableMint(leg.mint)) {
        if (stage === "reference") coinNeed(event, leg, done, needs);
      } else if (stage === "pools") poolsNeed(event, leg, input, done, needs);
      else if (stage === "trades") tradesNeed(event, leg, input, needs);
      else if (stage === "candles") candlesNeed(event, leg, input, done, needs);
    }
  }
  if (stage === "trades") {
    for (const [pool, hits] of needs.trades) {
      for (const r of mergeTradeWindows(pool, hits.map((h) => h.t))) {
        const state = done.has(r.key);
        if (state === undefined) needs.byKey.set(r.key, r);
        if (state !== true) for (const h of hits) if (h.t >= r.from && h.t <= r.to) needs.waiting.add(h.event);
      }
    }
  }
  return needs;
}

function walletNeeds(input: PlanInput, done: Done): MarketRequest[] {
  const span = MAX_TRADE_WINDOW_MS / SECOND;
  const times = input.events
    .filter((e) => e.kind === "swap" && !(input.cachedSignatures?.has(e.signature) ?? false))
    .map((e) => unix(e.blockTime))
    .filter((t) => !done.walletWindows.some((w) => w.from <= t && t < w.to));
  return planWindows(times, span).map((w) => ({ kind: "wallet_trades", key: walletTradesKey(w.from, w.to), wallet: input.wallet, ...w }));
}

function priceRequests(mints: ReadonlySet<string>, done: Done): MarketRequest[] {
  const todo = [...mints].filter((m) => !done.pricedMints.has(m)).sort();
  const out: MarketRequest[] = [];
  for (let i = 0; i < todo.length; i += TOKEN_PRICE_BATCH) {
    const batch = todo.slice(i, i + TOKEN_PRICE_BATCH);
    out.push({ kind: "token_prices", key: tokenPricesKey(batch), mints: batch });
  }
  return out;
}

function split(requests: readonly MarketRequest[], cached: ReadonlySet<string> | undefined): Pick<Plan, "requests" | "fromCache"> {
  return {
    requests: requests.filter((r) => !(cached?.has(r.key) ?? false)),
    fromCache: requests.filter((r) => cached?.has(r.key) ?? false),
  };
}

const LEG_STAGES: readonly LegStage[] = ["reference", "pools", "trades", "candles"];

/**
 * The next round of requests: the first stage that still has one. Stages run strictly in order (wallet trades,
 * SOL reference candles, token pools, pool trades, pool candles, token prices), each over the legs still
 * unpriced. An empty `requests` and `fromCache` means the evidence is complete. `waiting` collects, across
 * stages, the events whose evidence is not in (still to fetch, or failed).
 */
export function planRequests(input: PlanInput): Plan {
  const done = new Done(input.done);
  const events = input.events.filter((e) => e.kind !== "spam");
  const wallet = walletNeeds({ ...input, events }, done);
  if (wallet.length > 0) return { stage: "wallet_trades", ...split(wallet, input.cached), waiting: new Set(events.map(eventKey)) };
  const waiting = new Set<string>();
  let last = new Needs();
  for (const stage of LEG_STAGES) {
    last = stageNeeds(stage, events, input, done);
    for (const k of last.waiting) waiting.add(k);
    // A later stage's needs depend on this one's evidence: until it is in, every event still unpriced waits.
    if (last.byKey.size > 0) return { stage, ...split([...last.byKey.values()], input.cached), waiting: allUnpriced(events, input, waiting) };
  }
  const prices = priceRequests(last.prices, done);
  for (const m of last.prices) if (done.pricedMints.get(m) !== true) markWaiting(events, m, waiting);
  if (prices.length > 0) return { stage: "token_prices", requests: prices, fromCache: [], waiting };
  return { stage: "done", requests: [], fromCache: [], waiting };
}

function allUnpriced(events: readonly WalletEvent[], input: PlanInput, waiting: Set<string>): Set<string> {
  for (const e of events) if (unpricedLegs(e, input.evidenceFor(e)).length > 0) waiting.add(eventKey(e));
  return waiting;
}

function markWaiting(events: readonly WalletEvent[], mint: string, waiting: Set<string>): void {
  for (const e of events) if (e.legs.some((l) => l.mint === mint)) waiting.add(eventKey(e));
}
