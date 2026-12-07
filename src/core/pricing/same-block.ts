// same_block (M2-05): a leg priced on its own from other trades of its token in the same pool and the same
// slot; with none in the slot, the nearest trades within ±60 s. The price is the volume-weighted mean of
// those trades' USD prices for the token, weighted by the token amount of each trade:
//   Σ(price_i × amount_i) / Σ amount_i
// The receipt lists the trade ids, the pool and the window searched.
//
// CoinGecko `trades/range` has no data before 2026-05-01T00:00Z (BL-01 7438364099): an empty page there does
// not mean no trades happened, so events before the floor skip this tier and fall to `candle`.
import type { PoolTrade } from "../market/types";
import type { Leg, WalletEvent } from "../ledger/types";
import { pricedLeg } from "./own-fill";
import { orderPools } from "./pool-choice";
import { add, div, isPositive, mul, parseDecimal, rational, toDecimal, type Rational } from "./rational";
import { SOL_MINT } from "./reference-assets";
import { legFacts, type SourcedUsd } from "./sources";
import type { LegPrice, PoolChoiceReason, PoolChoiceReceipt, PoolRejectReason, PricingEvidence, SameBlockReceipt } from "./types";

/** First instant CoinGecko serves pool trades for (2026-05-01T00:00:00Z). */
export const POOL_TRADES_FLOOR_MS = 1_777_593_600_000;
export const SAME_BLOCK_WINDOW_MS = 60_000;

interface Fill {
  trade: PoolTrade;
  usd: Rational;
  amount: Rational;
}

function positive(text: string): Rational | null {
  try {
    const v = parseDecimal(text);
    return isPositive(v) ? v : null;
  } catch {
    return null;
  }
}

/** The token's side of a trade: its USD price and amount, or null when the trade does not price it. */
function fillOf(trade: PoolTrade, mint: string): Fill | null {
  if (trade.anomalous) return null;
  const side = trade.fromToken === mint ? [trade.fromPriceUsd, trade.fromAmount] : trade.toToken === mint ? [trade.toPriceUsd, trade.toAmount] : null;
  if (!side) return null;
  const usd = positive(side[0] ?? "");
  const amount = positive(side[1] ?? "");
  return usd && amount ? { trade, usd, amount } : null;
}

const byId = (a: Fill, b: Fill): number => (a.trade.id < b.trade.id ? -1 : a.trade.id > b.trade.id ? 1 : 0);

function vwap(fills: readonly Fill[]): Rational {
  let value = rational(0n);
  let amount = rational(0n);
  for (const f of fills) {
    value = add(value, mul(f.usd, f.amount));
    amount = add(amount, f.amount);
  }
  return div(value, amount);
}

/** The nearest fills within the window: every fill at the smallest distance from `at`. */
function nearest(fills: readonly Fill[], at: number): Fill[] {
  const dist = (f: Fill): number => {
    const d = f.trade.blockTime.getTime() - at;
    return d < 0 ? -d : d;
  };
  const inWindow = fills.filter((f) => dist(f) <= SAME_BLOCK_WINDOW_MS);
  if (inWindow.length === 0) return [];
  const best = inWindow.reduce((m, f) => (dist(f) < m ? dist(f) : m), SAME_BLOCK_WINDOW_MS);
  return inWindow.filter((f) => dist(f) === best);
}

/** Pools to search, in pool-choice order, then any other pool with trades of the token (by address). */
function poolOrder(event: WalletEvent, mint: string, fills: readonly Fill[], evidence: PricingEvidence): { pools: string[]; why: Map<string, PoolChoiceReason>; rejected: PoolChoiceReceipt["rejected"] } {
  const order = orderPools(mint, event.blockTime, evidence.pools?.[mint] ?? [], { needBase: false });
  const pools = order.ordered.map((p) => p.address);
  const why = new Map(order.why);
  const blocked = new Set(order.rejected.map((r) => r.pool));
  for (const pool of [...new Set(fills.map((f) => f.trade.pool))].sort()) {
    if (pools.includes(pool) || blocked.has(pool)) continue;
    pools.push(pool);
    why.set(pool, { code: "traded_in_window" });
  }
  return { pools, why, rejected: order.rejected };
}

function priceFromFills(event: WalletEvent, leg: Leg, fills: Fill[], pool: string, match: SameBlockReceipt["match"], choice: PoolChoiceReceipt): LegPrice {
  const sorted = [...fills].sort(byId);
  const usd = vwap(sorted);
  const t = event.blockTime.getTime();
  const sameBlock: SameBlockReceipt = {
    pool,
    slot: event.slot,
    match,
    window: { from: new Date(t - SAME_BLOCK_WINDOW_MS).toISOString(), to: new Date(t + SAME_BLOCK_WINDOW_MS).toISOString() },
    tradeIds: sorted.map((f) => f.trade.id),
  };
  const receiptIds = [...new Set(sorted.map((f) => f.trade.receiptId))];
  const first = sorted[0]!.trade;
  const src: SourcedUsd = {
    mint: leg.mint, usd, usdText: toDecimal(usd), source: "pool_trades", receiptId: receiptIds[0]!,
    trade: { id: first.id, txSignature: first.txSignature, pool, dex: null, block: first.block }, candle: null,
  };
  return pricedLeg({
    leg, unit: usd, tier: "same_block", src, role: "token", pricedFrom: leg.n, ratio: null, extraReceiptIds: receiptIds,
    notes: legFacts(event, leg), receiptExtra: { sameBlock, poolChoice: choice },
  });
}

/** One leg by same_block, or null. SOL legs are priced by the canonical candle instead. */
export function sameBlockForLeg(event: WalletEvent, leg: Leg, evidence: PricingEvidence): LegPrice | null {
  if (leg.mint === SOL_MINT || event.blockTime.getTime() < POOL_TRADES_FLOOR_MS) return null;
  const fills = (evidence.poolTrades ?? []).map((t) => fillOf(t, leg.mint)).filter((f): f is Fill => f !== null);
  if (fills.length === 0) return null;
  const { pools, why, rejected } = poolOrder(event, leg.mint, fills, evidence);
  const choice = (pool: string, skipped: string[], reason: PoolRejectReason): PoolChoiceReceipt => ({
    chosen: pool, reason: why.get(pool) ?? { code: "traded_in_window" }, rejected: [...rejected, ...skipped.map((p) => ({ pool: p, reason }))],
  });
  const skipped: string[] = [];
  for (const pool of pools) {
    const hit = fills.filter((f) => f.trade.pool === pool && f.trade.block === event.slot);
    if (hit.length > 0) return priceFromFills(event, leg, hit, pool, "same_slot", choice(pool, skipped, { code: "no_trade_in_slot" }));
    skipped.push(pool);
  }
  const skippedNear: string[] = [];
  for (const pool of pools) {
    const hit = nearest(fills.filter((f) => f.trade.pool === pool), event.blockTime.getTime());
    if (hit.length > 0) return priceFromFills(event, leg, hit, pool, "nearest_60s", choice(pool, skippedNear, { code: "no_trade_within_60s" }));
    skippedNear.push(pool);
  }
  return null;
}

export function sameBlock(event: WalletEvent, legs: readonly Leg[], evidence: PricingEvidence): LegPrice[] {
  return legs.map((leg) => sameBlockForLeg(event, leg, evidence)).filter((p): p is LegPrice => p !== null);
}
