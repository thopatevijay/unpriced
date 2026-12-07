// The dead-market record builder (M3-01). Pure: the recording step fetches, this module states what was fetched.
// Every fact carries the receipts of the responses it came from; a fact CoinGecko did not return (or whose request
// failed) is named in `recordCoverage` instead. Facts only: no value judgement, no outcome, no advice.
import type { PoolInfo, PoolTrade, SourcedCandle, TokenInfo, TokenPool, TokenPrice } from "../market/types";
import { DEAD_NO_TRADE_MS, lastTradeAt as lastNonAnomalous } from "./dead-rule";
import { isDead, knownTrades } from "./is-dead";
import { lastTradePrice } from "./price";
import { RECORD_FACTS, type DeadMarketRecord, type LiquidityPoint, type PoolStatus, type RecordFact, type SecurityFlags } from "./types";

/** A fetched fact source: its value, or why there is none (`failed`: the request failed; else not available). */
export type Fetched<T> = { ok: true; value: T } | { ok: false; failed: boolean };

export const notRequested = { ok: false, failed: false } as const;
export const requestFailed = { ok: false, failed: true } as const;

/** CoinGecko dex ids whose pools are launchpad bonding curves (their graduation comes from `pool()`). */
export const LAUNCHPAD_DEXES: ReadonlySet<string> = new Set(["pump-fun", "meteora-dbc"]);

export interface RecordFacts {
  /** When the facts were gathered: the rule is evaluated at this time. */
  at: Date;
  /** `tokens/multi`: last trade time and total reserve across all pools. */
  token: Fetched<TokenPrice>;
  /** The token's pools, inactive and bonding-curve ones included. */
  pools: Fetched<TokenPool[]>;
  /** `pool()` of each launchpad pool, by address (launchpad details). */
  launchpads: ReadonlyMap<string, Fetched<PoolInfo>>;
  /** Day candles of the last-traded pool, up to its last trade. */
  candles: Fetched<SourcedCandle[]>;
  /** The last-traded pool's trades in the seconds up to its last trade (`trades/range`). */
  lastTrades: Fetched<PoolTrade[]>;
  info: Fetched<TokenInfo>;
}

/** The pool whose last trade is the latest (the market that ended last); ties go to the larger reserve. */
export function lastTradedPool(pools: readonly TokenPool[]): TokenPool | null {
  let best: TokenPool | null = null;
  for (const p of pools) {
    if (!p.lastTradeAt) continue;
    const t = p.lastTradeAt.getTime();
    const b = best?.lastTradeAt?.getTime() ?? -1;
    if (t > b || (t === b && Number(p.reserveUsd ?? 0) > Number(best?.reserveUsd ?? 0))) best = p;
  }
  return best;
}

const ids = (...lists: (readonly number[])[]): number[] => [...new Set(lists.flat())].sort((a, b) => a - b);
const value = <T>(f: Fetched<T>): T | null => (f.ok ? f.value : null);

function poolStatus(p: TokenPool, launch: Fetched<PoolInfo> | undefined, at: Date): PoolStatus {
  const lp = launch?.ok ? launch.value.launchpad : null;
  const base = { pool: p.address, dex: p.dex, reserveUsd: p.reserveUsd, lastTradeAt: p.lastTradeAt?.toISOString() ?? null };
  if (lp || LAUNCHPAD_DEXES.has(p.dex)) return { ...base, status: "bonding_curve", graduated: lp ? lp.completed : null };
  const quiet = !p.lastTradeAt || at.getTime() - p.lastTradeAt.getTime() >= DEAD_NO_TRADE_MS;
  return { ...base, status: quiet ? "inactive" : "active", graduated: null };
}

function series(candles: readonly SourcedCandle[]): LiquidityPoint[] {
  return [...candles]
    .sort((a, b) => a.ts.getTime() - b.ts.getTime())
    .map((c) => ({ day: c.ts.toISOString().slice(0, 10), reserveUsd: null, volumeUsd: c.volume }));
}

function honeypot(text: string | null): boolean | null {
  return text === "true" ? true : text === "false" ? false : null;
}

/** The trade at the last trade's second (non-anomalous, of this mint), newest first as CoinGecko lists them. */
function tradeAt(mint: string, at: Date | null, trades: readonly PoolTrade[]): PoolTrade | null {
  if (!at) return null;
  const second = Math.floor(at.getTime() / 1000);
  return trades.find((t) => !t.anomalous && (t.fromToken === mint || t.toToken === mint) && Math.floor(t.blockTime.getTime() / 1000) === second) ?? null;
}

export function buildDeadMarketRecord(mint: string, facts: RecordFacts): DeadMarketRecord {
  const token = value(facts.token);
  const fetchedTrades = value(facts.lastTrades) ?? [];
  const tradeReceipts = ids(fetchedTrades.map((t) => t.receiptId));
  const factReceipts: Partial<Record<RecordFact, number[]>> = {};

  const trades = knownTrades(mint, token?.lastTradeAt ?? null, fetchedTrades);
  const rule = token ? isDead({ trades, totalReserveUsd: token.totalReserveUsd }, facts.at) : null;
  const lastTradeAt = token ? lastNonAnomalous(facts.at, trades) : null;
  // A mint CoinGecko returned nothing for (no last trade, no reserve) has no rule outcome to state.
  const known = token !== null && (token.lastTradeAt !== null || token.totalReserveUsd !== null);
  if (known) factReceipts.dead_rule = ids([token.receiptId], tradeReceipts);
  if (lastTradeAt && token) factReceipts.last_trade_at = ids([token.receiptId], tradeReceipts);

  const last = tradeAt(mint, lastTradeAt, fetchedTrades);
  if (last) factReceipts.last_trade_usd = [last.receiptId];

  const candles = value(facts.candles) ?? [];
  if (candles.length > 0) factReceipts.liquidity_series = ids(candles.map((c) => c.receiptId));
  const price = lastTradePrice(mint, lastTradeAt, last, candles);
  if (price) factReceipts.last_trade_price_usd = price.receiptIds;

  const reserveUsdNow = token?.totalReserveUsd ?? null;
  if (token && reserveUsdNow !== null) factReceipts.reserve_usd_now = [token.receiptId];

  const pools = value(facts.pools) ?? [];
  const poolStatusList = pools.map((p) => poolStatus(p, facts.launchpads.get(p.address), facts.at));
  if (pools.length > 0) {
    const launchReceipts = [...facts.launchpads.values()].flatMap((l) => (l.ok ? [l.value.receiptId] : []));
    factReceipts.pool_status = ids(pools.map((p) => p.receiptId), launchReceipts);
  }

  const info = value(facts.info);
  const topHolderShare = info?.top10HolderPercent ?? null;
  if (info && topHolderShare !== null) factReceipts.top_holder_share = [info.receiptId];
  const flags: SecurityFlags | null = info ? { mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority, isHoneypot: honeypot(info.isHoneypot) } : null;
  const hasFlags = flags !== null && (flags.mintAuthority !== null || flags.freezeAuthority !== null || flags.isHoneypot !== null);
  if (info && hasFlags) factReceipts.security_flags = [info.receiptId];

  return {
    mint,
    lastTradeAt,
    lastTradeUsd: last?.volumeUsd ?? null,
    lastTradePriceUsd: price?.usd ?? null,
    lastTradePriceSource: price?.source ?? null,
    liquiditySeries: series(candles),
    reserveUsdNow,
    poolStatus: poolStatusList,
    topHolderShare,
    securityFlags: hasFlags ? flags : null,
    deadRule: rule?.rule ?? null,
    recordCoverage: RECORD_FACTS.filter((f) => !factReceipts[f]),
    receiptIds: ids(...Object.values(factReceipts)),
    factReceipts,
  };
}

/** The window (`trades/range`) that holds a pool's last trade: the minute before it, through its second. */
export function lastTradeWindow(lastTradeAt: Date): { from: Date; to: Date } {
  return { from: new Date(lastTradeAt.getTime() - 60_000), to: new Date(lastTradeAt.getTime() + 1_000) };
}

