// `scans.pricing_coverage` (M2-06, B6 #15): an honest summary of what pricing could and could not do. Counts
// by tier and by needs_review reason, spam events excluded, and the coverage facts: a CoinGecko window that
// returned nothing is stated ("CoinGecko has no record before X"), never hidden. Pure.
import type { CoverageFact, PricingCoverage } from "../scans/types";
import type { MarketResult } from "./market-results";
import { CANONICAL_SOL_USDC_POOL } from "./reference-assets";
import type { PriceTier } from "./types";

export interface CoverageCounts {
  priced: Partial<Record<string, number>>;
  needsReview: Partial<Record<string, number>>;
}

/** Counts by tier and by needs_review reason; `n` is how many assignments a row stands for (default 1). */
export function countAssignments(rows: readonly { tier: PriceTier | string; reason: string | null; n?: number }[]): CoverageCounts {
  const priced: Record<string, number> = {};
  const needsReview: Record<string, number> = {};
  for (const r of rows) {
    const n = r.n ?? 1;
    if (r.tier === "needs_review") needsReview[r.reason ?? "unknown"] = (needsReview[r.reason ?? "unknown"] ?? 0) + n;
    else priced[r.tier] = (priced[r.tier] ?? 0) + n;
  }
  return { priced, needsReview };
}

/**
 * What an empty answer proves:
 * - OHLCV returns the candles up to `before_timestamp`, however far back they are, so an empty answer means the
 *   pool has no candle of that timeframe before it: "no record before X", X the latest such `before_timestamp`.
 * - Every wallet-trades window holds swaps of the wallet; when every window came back empty, CoinGecko has no
 *   record of the wallet's trades at the times asked (`noRecordBefore` null).
 * Pool trades windows are ±60 s around an event: an empty one only says nobody traded then, so it states nothing.
 */
export function coverageFacts(results: readonly MarketResult[]): CoverageFact[] {
  const emptyOhlcv = new Map<string, number>();
  let walletWindows = 0;
  let walletEmpty = 0;
  for (const r of results) {
    if (!r.ok) continue;
    const q = r.request;
    if (q.kind === "ohlcv" && r.data.kind === "ohlcv" && r.data.empty === true) {
      const source = `pool ${q.pool} ${q.timeframe} candles`;
      const seen = emptyOhlcv.get(source) ?? 0;
      emptyOhlcv.set(source, q.beforeTs > seen ? q.beforeTs : seen);
    }
    if (q.kind === "wallet_trades" && r.data.kind === "wallet_trades") {
      walletWindows += 1;
      if (r.data.trades.length === 0) walletEmpty += 1;
    }
  }
  const facts: CoverageFact[] = [...emptyOhlcv].map(([source, before]) => ({ source, noRecordBefore: new Date(before * 1000).toISOString() }));
  if (walletWindows > 0 && walletEmpty === walletWindows) facts.push({ source: "wallet trades", noRecordBefore: null });
  return facts.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
}

/** Plain-language line for a fact. Facts only. */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "13 Aug 2025" (UTC) from an ISO time; the text itself when it is not one. */
function day(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** What a fact's source is, in plain words (M2-07): "the SOL/USDC pool 58oQCh…hLYQo2, prices by the hour". */
function sourceText(source: string): string {
  const m = /^pool ([1-9A-HJ-NP-Za-km-z]{32,44}) (second|minute|hour) candles$/.exec(source);
  if (!m?.[1]) return source;
  const short = `${m[1].slice(0, 6)}…${m[1].slice(-6)}`;
  return `${m[1] === CANONICAL_SOL_USDC_POOL ? "the SOL/USDC pool" : "pool"} ${short}, prices by the ${m[2]}`;
}

export function coverageFactText(fact: CoverageFact): string {
  return fact.noRecordBefore === null
    ? `CoinGecko has no record for the times asked: ${sourceText(fact.source)}`
    : `CoinGecko has no record before ${day(fact.noRecordBefore)}: ${sourceText(fact.source)}`;
}

export function pricingCoverage(input: {
  legsTotal: number;
  counts: CoverageCounts;
  spamExcluded: number;
  facts: CoverageFact[];
}): PricingCoverage {
  return { legsTotal: input.legsTotal, priced: input.counts.priced, needsReview: input.counts.needsReview, spamExcluded: input.spamExcluded, facts: input.facts };
}
