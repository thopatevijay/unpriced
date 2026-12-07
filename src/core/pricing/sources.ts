// Where a sourced USD unit price comes from (M2-04): a CoinGecko trade of the same transaction, a cached
// trade price, or the pool candle that contains the block time. Pure lookups over the evidence object;
// nothing is fetched and nothing is estimated.
import type { SourcedCandle } from "../market/types";
import type { Leg, WalletEvent } from "../ledger/types";
import { CANDLE_LADDER } from "./reference-assets";
import { fromRaw, isPositive, parseDecimal, type Rational } from "./rational";
import type { PriceReceipt, PricingEvidence, TradeEvidence } from "./types";

export interface SourcedUsd {
  mint: string;
  usd: Rational;
  /** The decimal string exactly as the source gave it. */
  usdText: string;
  source: PriceReceipt["source"];
  receiptId: number;
  trade: PriceReceipt["trade"];
  candle: PriceReceipt["candle"];
}

/** Whole-token amount of a leg, exact. */
export const legAmount = (leg: Leg): Rational => fromRaw(leg.rawAmount, leg.decimals);

export const tradeLegs = (legs: readonly Leg[]): Leg[] => legs.filter((l) => l.role === "trade");

function positiveDecimal(text: string | null | undefined): Rational | null {
  if (!text) return null;
  try {
    const value = parseDecimal(text);
    return isPositive(value) ? value : null;
  } catch {
    return null;
  }
}

const byTradeOrder = (a: TradeEvidence, b: TradeEvidence): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : (a.pool ?? "") < (b.pool ?? "") ? -1 : (a.pool ?? "") > (b.pool ?? "") ? 1 : 0;

/** The USD price CoinGecko recorded for `mint` in a (non-anomalous) trade of this transaction. */
function fromTrades(event: WalletEvent, mint: string, evidence: PricingEvidence): SourcedUsd | null {
  const hops = (evidence.trades ?? []).filter((t) => t.txSignature === event.signature && !t.anomalous).sort(byTradeOrder);
  for (const t of hops) {
    const text = t.fromToken === mint ? t.fromPriceUsd : t.toToken === mint ? t.toPriceUsd : null;
    const usd = positiveDecimal(text);
    if (!usd || !text) continue;
    return {
      mint,
      usd,
      usdText: text,
      source: "trade",
      receiptId: t.receiptId,
      trade: { id: t.id, txSignature: t.txSignature, pool: t.pool ?? "", dex: t.dex ?? null, block: t.block },
      candle: null,
    };
  }
  return null;
}

/**
 * A `trade_price_cache` row holds a single-hop trade signed by the wallet, without token addresses:
 * CoinGecko's `from` token is the one the wallet sold, i.e. its outgoing trade leg. Used only when the
 * event has exactly one outgoing and one incoming trade leg.
 */
function fromCache(event: WalletEvent, legs: readonly Leg[], mint: string, evidence: PricingEvidence): SourcedUsd | null {
  const trades = tradeLegs(legs);
  const out = trades.filter((l) => l.direction === "out");
  const into = trades.filter((l) => l.direction === "in");
  if (out.length !== 1 || into.length !== 1) return null;
  const row = (evidence.cachedTrades ?? []).find((c) => c.txSignature === event.signature && c.receiptId !== null);
  if (!row || row.receiptId === null) return null;
  const text = out[0]?.mint === mint ? row.fromTokenUsd : into[0]?.mint === mint ? row.toTokenUsd : null;
  const usd = positiveDecimal(text);
  if (!usd || !text) return null;
  return {
    mint,
    usd,
    usdText: text,
    source: "cached_trade",
    receiptId: row.receiptId,
    trade: { id: null, txSignature: row.txSignature, pool: row.pool, dex: null, block: row.block },
    candle: null,
  };
}

/** The sourced USD of `mint` from this transaction's own CoinGecko trade (live, then cached). */
export function tradeUsd(event: WalletEvent, legs: readonly Leg[], mint: string, evidence: PricingEvidence): SourcedUsd | null {
  return fromTrades(event, mint, evidence) ?? fromCache(event, legs, mint, evidence);
}

/** Start of the candle of `seconds` that contains `at`, in ms (integer arithmetic on the timestamp). */
function bucketStart(at: Date, seconds: number): number {
  const ms = at.getTime();
  const width = seconds * 1000;
  return ms - (((ms % width) + width) % width);
}

/**
 * The close of the candle that contains the block time: a second candle first, then a minute candle.
 * `pool` restricts the candles to one pool (the canonical SOL/USDC pool for the reference candle).
 */
export function candleUsd(candles: readonly SourcedCandle[] | undefined, at: Date, mint: string, pool: string | null): SourcedUsd | null {
  for (const rung of CANDLE_LADDER) {
    const start = bucketStart(at, rung.seconds);
    const hit = (candles ?? [])
      .filter((c) => c.timeframe === rung.timeframe && c.ts.getTime() === start && (pool === null || c.pool === pool))
      .sort((a, b) => (a.pool < b.pool ? -1 : a.pool > b.pool ? 1 : a.receiptId - b.receiptId))[0];
    const usd = positiveDecimal(hit?.close);
    if (!hit || !usd) continue;
    return {
      mint,
      usd,
      usdText: hit.close,
      source: "candle",
      receiptId: hit.receiptId,
      trade: null,
      candle: { pool: hit.pool, timeframe: hit.timeframe, ts: hit.ts.toISOString(), close: hit.close },
    };
  }
  return null;
}

/** Facts about a leg the receipt must state: a Token-2022 transfer fee withheld on what arrived. */
export function legNotes(event: WalletEvent, leg: Leg): string[] {
  const fees = event.notes?.transfer_fee;
  if (!Array.isArray(fees)) return [];
  return fees
    .filter((f): f is { mint: string; withheld: string } => typeof f === "object" && f !== null && (f as { mint?: unknown }).mint === leg.mint)
    .filter((f) => typeof f.withheld === "string")
    .map((f) => `transfer fee withheld: ${f.withheld}`);
}

const ROLE_FACTS: Readonly<Partial<Record<Leg["role"], string>>> = {
  fee: "network fee: not a trade",
  tip: "tip: not a trade",
  platform_fee: "platform fee: not a trade",
};

/**
 * Facts for a leg priced on its own (M2-05 tiers): the transfer-fee note, and for a fee, tip, platform-fee or
 * rent leg a statement that it is not a trade (rent keeps its kind: a deposit or a refund).
 */
export function legFacts(event: WalletEvent, leg: Leg): string[] {
  const facts = legNotes(event, leg);
  if (leg.role === "rent") facts.push(`rent ${leg.direction === "out" ? "deposit" : "refund"}: not a trade`);
  const role = ROLE_FACTS[leg.role];
  if (role) facts.push(role);
  return facts;
}
