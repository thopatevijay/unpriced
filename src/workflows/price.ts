// The scan's `price` work (M2-06, ADR 0005, ADR 0006). One call = one chunk of at most `budgetMs` (~240 s);
// the workflow calls it again (a new step) until it reports `done`.
//   fetch:  plan the next round of CoinGecko requests (plan-requests.ts) from the events and the results stored
//           so far, make them through the market adapter (shared bucket, per-scan cap, breaker), and store each
//           result as it lands. A resumed chunk re-plans from what is stored and repeats no request.
//   assign: run the tier chain per event, then commit assignments + receipt detail, spam marks, legs_priced and
//           the cursor in one statement per chunk of events. Last, write pricing_coverage.
// A spent budget, the time budget of the last allowed step, or a breaker open at the last step end the fetch
// early: the legs still waiting for evidence become needs_review `budget`. The scan never fails for it.
import type { Logger } from "pino";
import {
  commitPriceChunk,
  finishPriceFetch,
  finishPricing,
  getPriceState,
  listScanEvents,
  loadMarketResults,
  saveMarketResult,
  scanAssignmentSummary,
  type AnyDb,
  type AssignedLeg,
  type StoredEvent,
  unassignedLegIds,
  upsertPriceAssignments,
} from "@/adapters/db";
import { readOhlcWindow } from "@/adapters/coingecko/cache";
import { PRE_2022_SLOT } from "@/core/ledger/coverage";
import type { WalletEvent } from "@/core/ledger/types";
import { isMarketError, type MarketData } from "@/core/market/port";
import type { CachedTradePrice } from "@/core/market/types";
import { countAssignments, coverageFacts, pricingCoverage } from "@/core/pricing/coverage";
import { assignPrice } from "@/core/pricing/engine";
import { evidenceIndex, toDone, trimCandles, trimCoinPoints, type EvidenceIndex, type MarketPayload, type MarketResult } from "@/core/pricing/market-results";
import { eventKey, planRequests, RUNG_SECONDS, type MarketRequest, type Plan } from "@/core/pricing/plan-requests";
import type { HistoryGap } from "@/core/pricing/types";
import type { PricingCoverage } from "@/core/scans/types";

export const PRICE_CHUNK_BUDGET_MS = 240_000;
/** No new round starts with less than this left in the chunk (one call's timeout plus retries). */
const ROUND_RESERVE_MS = 60_000;
export const PRICE_CONCURRENCY = 6;
/** Events per assignment commit. */
export const ASSIGN_CHUNK_EVENTS = 250;

export interface PriceDeps {
  db: AnyDb;
  market: MarketData;
  log: Logger;
  budgetMs?: number;
  concurrency?: number;
  now?: () => number;
  /** M2-03: rates the scan's read needs before it completes (`usd` is a 0-call no-op). */
  ensureFx?: (from: Date, to: Date) => Promise<unknown>;
}

export interface PriceChunkResult {
  done: boolean;
  /** Set when the breaker is open: the scan waits (`waiting_for_data`) and the next chunk starts after this. */
  retryAt: Date | null;
  requests: number;
  rounds: number;
}

type FetchOutcome = { kind: "complete" | "budget" | "time" | "circuit"; retryAt: Date | null; requests: number; rounds: number };

/** Thrown when another writer moved the checkpoint first; the step retries from the stored state. */
export class ConcurrentPriceError extends Error {
  override name = "ConcurrentPriceError";
  constructor() {
    super("concurrent_update");
  }
}

interface ScanContext {
  scanId: string;
  wallet: string;
  events: StoredEvent[];
  timesMs: number[];
  signatures: Set<string>;
  cachedTrades: Map<string, CachedTradePrice>;
  historyGaps: HistoryGap[];
}

export async function runPriceChunk(deps: PriceDeps, scanId: string, lastChunk: boolean): Promise<PriceChunkResult> {
  const now = deps.now ?? Date.now;
  const deadline = now() + (deps.budgetMs ?? PRICE_CHUNK_BUDGET_MS);
  const state = await getPriceState(deps.db, scanId);
  if (!state) throw new Error("scan_not_found");
  if (state.phase === "done") return { done: true, retryAt: null, requests: 0, rounds: 0 };
  const ctx = await scanContext(deps, scanId, state.wallet, state.historyCoverage);
  let outcome: FetchOutcome = { kind: "complete", retryAt: null, requests: 0, rounds: 0 };
  if (state.phase === "fetch") {
    outcome = await fetchEvidence(deps, ctx, deadline, lastChunk);
    if (outcome.kind === "circuit" && !lastChunk) return { done: false, retryAt: outcome.retryAt, requests: outcome.requests, rounds: outcome.rounds };
    if (outcome.kind === "time" && !lastChunk) return { done: false, retryAt: null, requests: outcome.requests, rounds: outcome.rounds };
    const stop = outcome.kind === "complete" ? null : outcome.kind;
    if (!(await finishPriceFetch(deps.db, scanId, stop))) throw new ConcurrentPriceError();
    deps.log.info({ requests: outcome.requests, rounds: outcome.rounds, stop }, "price evidence gathered");
  }
  if (ctx.timesMs.length > 0) await deps.ensureFx?.(new Date(Math.min(...ctx.timesMs)), new Date(Math.max(...ctx.timesMs)));
  await assignAll(deps, ctx);
  return { done: true, retryAt: null, requests: outcome.requests, rounds: outcome.rounds };
}

async function scanContext(deps: PriceDeps, scanId: string, wallet: string, coverage: string | null): Promise<ScanContext> {
  const events = await listScanEvents(deps.db, scanId);
  const swaps = events.filter((e) => e.kind === "swap").map((e) => e.signature);
  return {
    scanId,
    wallet,
    events,
    timesMs: events.map((e) => e.blockTime.getTime()),
    signatures: new Set(events.map((e) => e.signature)),
    cachedTrades: swaps.length > 0 ? await deps.market.cachedTradePrices(swaps) : new Map(),
    historyGaps: coverage === "pre_2022_gap" ? [{ fromSlot: 0, toSlot: PRE_2022_SLOT - 1 }] : [],
  };
}

function planFor(ctx: ScanContext, results: readonly MarketResult[], cached?: ReadonlySet<string>): { plan: Plan; index: EvidenceIndex } {
  const index = evidenceIndex(results, { cachedTrades: ctx.cachedTrades, historyGaps: ctx.historyGaps });
  const plan = planRequests({
    wallet: ctx.wallet,
    events: ctx.events,
    done: toDone(results),
    cached,
    cachedSignatures: new Set(ctx.cachedTrades.keys()),
    evidenceFor: (e) => index.evidenceFor(e),
    poolsOf: (mint) => index.poolsOf(mint),
  });
  return { plan, index };
}

/** Keys of planned OHLCV requests whose exact answer the cache holds as immutable (0 calls). */
async function cachedKeys(db: AnyDb, requests: readonly MarketRequest[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const r of requests) {
    if (r.kind !== "ohlcv") continue;
    const key = { pool: r.pool, timeframe: `${r.timeframe}:1`, token: "base", beforeTs: new Date(r.beforeTs * 1000), limit: r.limit, candleSeconds: RUNG_SECONDS[r.timeframe] };
    if (await readOhlcWindow(db, key)) out.add(r.key);
  }
  return out;
}

async function fetchEvidence(deps: PriceDeps, ctx: ScanContext, deadline: number, lastChunk: boolean): Promise<FetchOutcome> {
  const now = deps.now ?? Date.now;
  const reserve = Math.min(ROUND_RESERVE_MS, deps.budgetMs ?? PRICE_CHUNK_BUDGET_MS);
  const out: FetchOutcome = { kind: "complete", retryAt: null, requests: 0, rounds: 0 };
  for (;;) {
    const results = await loadMarketResults(deps.db, ctx.scanId);
    const first = planFor(ctx, results).plan;
    const cached = await cachedKeys(deps.db, first.requests);
    const plan = cached.size > 0 ? planFor(ctx, results, cached).plan : first;
    const round = [...plan.fromCache, ...plan.requests];
    if (round.length === 0) return out;
    if (out.rounds > 0 && deadline - now() < reserve) return { ...out, kind: "time" };
    out.rounds += 1;
    const stop = await runRound(deps, ctx, round, lastChunk ? deadline : Number.POSITIVE_INFINITY);
    out.requests += stop.made;
    deps.log.info({ round: out.rounds, stage: plan.stage, planned: round.length, fromCache: plan.fromCache.length, made: stop.made, stop: stop.kind }, "price round");
    if (stop.kind !== null) return { ...out, kind: stop.kind, retryAt: stop.retryAt };
  }
}

/** Runs one round's requests, `concurrency` at a time. Stops starting new ones at a budget, breaker or deadline stop. */
async function runRound(
  deps: PriceDeps,
  ctx: ScanContext,
  round: readonly MarketRequest[],
  hardDeadline: number,
): Promise<{ made: number; kind: FetchOutcome["kind"] | null; retryAt: Date | null }> {
  const now = deps.now ?? Date.now;
  const state = { next: 0, made: 0, kind: null as FetchOutcome["kind"] | null, retryAt: null as Date | null };
  const worker = async (): Promise<void> => {
    while (state.kind === null && state.next < round.length) {
      if (now() >= hardDeadline) {
        state.kind = "time";
        return;
      }
      const request = round[state.next++]!;
      const result = await execute(deps.market, request, ctx);
      if (result.kind === "stored") {
        await saveMarketResult(deps.db, ctx.scanId, result.result);
        state.made += 1;
      } else if (state.kind === null) {
        state.kind = result.kind;
        state.retryAt = result.retryAt;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(deps.concurrency ?? PRICE_CONCURRENCY, round.length) }, worker));
  return state;
}

type Executed = { kind: "stored"; result: MarketResult } | { kind: "budget" | "circuit"; retryAt: Date | null };

async function execute(market: MarketData, request: MarketRequest, ctx: ScanContext): Promise<Executed> {
  try {
    return { kind: "stored", result: { request, ok: true, data: await fetchPayload(market, request, ctx) } };
  } catch (error) {
    if (isMarketError(error, "budget_exceeded")) return { kind: "budget", retryAt: null };
    if (isMarketError(error, "circuit_open")) {
      const retryAt = (error as { retryAt?: unknown }).retryAt;
      return { kind: "circuit", retryAt: retryAt instanceof Date ? retryAt : new Date(String(retryAt)) };
    }
    if (!isMarketError(error)) throw error;
    return { kind: "stored", result: { request, ok: false, error: error.code, httpStatus: error.httpStatus } };
  }
}

const at = (unix: number): Date => new Date(unix * 1000);

async function fetchPayload(market: MarketData, r: MarketRequest, ctx: ScanContext): Promise<MarketPayload> {
  switch (r.kind) {
    case "wallet_trades": {
      const { trades } = await market.walletTrades(r.wallet, null, at(r.from), at(r.to));
      return { kind: "wallet_trades", trades: trades.filter((t) => ctx.signatures.has(t.txSignature)) };
    }
    case "token_pools":
      return { kind: "token_pools", pools: await market.tokenPools(r.mint, { includeInactive: true }) };
    case "ohlcv": {
      const candles = await market.poolOhlcv(r.pool, r.timeframe, 1, at(r.beforeTs), r.limit);
      return { kind: "ohlcv", candles: trimCandles(candles, ctx.timesMs, r.timeframe), empty: candles.length === 0 };
    }
    case "pool_trades":
      return { kind: "pool_trades", trades: (await market.poolTradesRange(r.pool, at(r.from), at(r.to))).trades };
    case "token_prices":
      return { kind: "token_prices", prices: await market.tokenPrices(r.mints) };
    case "coin_chart": {
      const chart = await market.marketChartRange(r.coinId, "usd", at(r.from), at(r.to), "hourly");
      const points = chart.prices.map((p) => ({ mint: r.mint, coinId: r.coinId, ts: p.ts, usd: p.value, receiptId: chart.receiptId }));
      return { kind: "coin_chart", points: trimCoinPoints(points, ctx.timesMs) };
    }
  }
}

/**
 * The rule's market half (M2-01 spam.ts): an inbound-only receipt whose every token is an unsolicited mint
 * (`notes.unsolicited`) that CoinGecko answers with no pool and no price.
 */
export function isSpamByMarket(event: WalletEvent, index: EvidenceIndex): boolean {
  const unsolicited = event.notes?.unsolicited;
  if (!Array.isArray(unsolicited) || unsolicited.length === 0) return false;
  if (event.kind !== "airdrop_like" && event.kind !== "transfer_in") return false;
  const trades = event.legs.filter((l) => l.role === "trade");
  if (trades.length === 0 || trades.some((l) => l.direction !== "in" || !unsolicited.includes(l.mint))) return false;
  return trades.every((l) => index.hasNoMarket(l.mint));
}

async function assignAll(deps: PriceDeps, ctx: ScanContext): Promise<void> {
  const state = await getPriceState(deps.db, ctx.scanId);
  if (!state || state.phase !== "assign") return;
  const results = await loadMarketResults(deps.db, ctx.scanId);
  const { plan, index } = planFor(ctx, results);
  // Legs still waiting for evidence when fetching stopped (or whose request failed) are needs_review `budget`.
  const waiting = plan.waiting;
  let cursor = state.cursor;
  const todo = ctx.events.filter((e) => cursor === null || e.id > cursor);
  for (let i = 0; i < todo.length; i += ASSIGN_CHUNK_EVENTS) {
    const chunk = todo.slice(i, i + ASSIGN_CHUNK_EVENTS);
    const assigned: AssignedLeg[] = [];
    const spamEventIds: number[] = [];
    for (const stored of chunk) {
      const spam = isSpamByMarket(stored, index);
      if (spam) spamEventIds.push(stored.id);
      const event: WalletEvent = spam ? { ...stored, kind: "spam" } : stored;
      const priced = assignPrice(event, event.legs, index.evidenceFor(event, waiting.has(eventKey(event))));
      for (const p of priced) assigned.push({ legId: stored.legs.find((l) => l.n === p.n)!.id, assignment: p.assignment, receipt: p.receipt });
    }
    const next = chunk[chunk.length - 1]!.id;
    if (!(await commitPriceChunk(deps.db, { scanId: ctx.scanId, prevCursor: cursor, nextCursor: next, assigned, spamEventIds }))) throw new ConcurrentPriceError();
    cursor = next;
  }
  const coverage = await finishWithCoverage(deps.db, ctx.scanId, results);
  deps.log.info({ ...coverage, facts: coverage.facts?.length ?? 0 }, "pricing done");
}

/** Writes pricing_coverage from what is stored and ends pricing. */
async function finishWithCoverage(db: AnyDb, scanId: string, results: readonly MarketResult[]): Promise<PricingCoverage> {
  const summary = await scanAssignmentSummary(db, scanId);
  const counts = countAssignments(summary.rows);
  const coverage = pricingCoverage({ legsTotal: summary.legsTotal, counts, spamExcluded: summary.spamEvents, facts: coverageFacts(results) });
  if (!(await finishPricing(db, scanId, coverage))) throw new ConcurrentPriceError();
  return coverage;
}

/**
 * After a price step failed its retries (M2-06): every leg without an assignment becomes needs_review `budget`
 * (its evidence was never gathered), pricing_coverage is written, and the scan moves on. Returns the legs marked.
 */
export async function failPricingRemainder(db: AnyDb, scanId: string): Promise<number> {
  const state = await getPriceState(db, scanId);
  if (!state || state.phase === "done") return 0;
  const ids = await unassignedLegIds(db, scanId);
  await upsertPriceAssignments(db, ids.map((legId) => ({ legId, tier: "needs_review" as const, usdUnitPrice: null, receiptId: null, reason: "budget" as const })));
  await finishWithCoverage(db, scanId, await loadMarketResults(db, scanId));
  return ids.length;
}
