// Pure view logic of the dead-token screens (docs/design/screens/dead-tokens.md): the rule sentences, the token label,
// the held amount, the series points and the per-fact sources. Facts only: everything here restates a stored fact.
import type { StoredReceipt } from "@/adapters/db";
import { formatRawAmount } from "@/core/amount";
import { displaySymbol, tokenLabel as coreTokenLabel } from "@/core/ledger/symbol";
import type { LastTradeValue } from "@/core/records/price";
import type { RecordFact } from "@/core/records/types";
import type { DeadRecordRow } from "@/db/schema";
import { exactAmount, formatMoney, formatUnitPrice, shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";

const DAY_MS = 86_400_000;
/** The rule's thresholds (M3-01 `isDead`): no regular trade for 30 days, or under $100 left in all markets. */
const NO_TRADE_DAYS = 30;
const LOW_RESERVE_USD = 100;

/** The order facts are listed in, on screen and in Sources. */
export const FACT_ORDER: readonly RecordFact[] = [
  "dead_rule",
  "last_trade_at",
  "last_trade_usd",
  "last_trade_price_usd",
  "reserve_usd_now",
  "pool_status",
  "liquidity_series",
  "top_holder_share",
  "security_flags",
];

/** True when a symbol is known for `mint` (else the label is the shortened address, shown once). */
export const hasSymbol = (mint: string): boolean => displaySymbol(mint) !== null;

/** The sanitised symbol when one is known by mint, else the shortened token address (the mint is the identity). */
export function tokenLabel(mint: string): string {
  return coreTokenLabel(mint);
}

export type RuleMet = { kind: "noTrades"; days: number } | { kind: "lowReserve" };

/** Days from the last trade to when the record was written (the time the rule was evaluated). */
export function daysWithoutTrade(row: Pick<DeadRecordRow, "lastTradeAt" | "createdAt">): number | null {
  if (!row.lastTradeAt) return null;
  return Math.floor((row.createdAt.getTime() - row.lastTradeAt.getTime()) / DAY_MS);
}

/** Every rule the stored facts meet, the one that fired first. Both can show (dead-tokens.md `RuleMet`). */
export function rulesMet(row: Pick<DeadRecordRow, "deadRule" | "lastTradeAt" | "createdAt" | "reserveUsdNow">): RuleMet[] {
  const days = daysWithoutTrade(row);
  const noTrades: RuleMet | null =
    days !== null && (row.deadRule === "no_trade_30d" || days >= NO_TRADE_DAYS) ? { kind: "noTrades", days } : null;
  const low = row.reserveUsdNow !== null && Number(row.reserveUsdNow) < LOW_RESERVE_USD;
  const lowReserve: RuleMet | null = row.deadRule === "reserve_below_100" || low ? { kind: "lowReserve" } : null;
  const both = row.deadRule === "reserve_below_100" ? [lowReserve, noTrades] : [noTrades, lowReserve];
  return both.filter((r): r is RuleMet => r !== null);
}

export function ruleSentence(rule: RuleMet): string {
  return rule.kind === "noTrades" ? t("deadTokens.rule.noTrades", { days: rule.days }) : t("deadTokens.rule.lowReserve");
}

export interface HeldView {
  text: string;
  known: boolean;
}

/** The wallet's net amount at the last trade, exact. Negative means part of the history wasn't read. */
export function heldView(held: { raw: string; decimals: number } | null | undefined): HeldView {
  if (!held || /^0+$/.test(held.raw)) return { text: t("deadTokens.held.none"), known: true };
  if (held.raw.startsWith("-")) return { text: t("deadTokens.held.unknown"), known: false };
  const one = BigInt(held.raw) === 10n ** BigInt(held.decimals) ? "yes" : "no";
  return { text: t("deadTokens.held.amount", { amount: exactAmount(held.raw, held.decimals), one }), known: true };
}

export interface ValueView {
  /** `value`: a number in the chosen fiat; `gap`: no rate for that hour; `noPrice`: no price recorded; `unknown`: held amount not known. */
  kind: "value" | "gap" | "noPrice" | "unknown";
  text: string;
}

/** The value at the last trade in the chosen fiat, or why there is none (never a number without a rate). */
export function valueView(row: Pick<DeadRecordRow, "lastTradePriceUsd">, held: { raw: string } | null | undefined, v: LastTradeValue, short = false): ValueView {
  if (held?.raw.startsWith("-")) return { kind: "unknown", text: t("deadTokens.value.unknown") };
  if (row.lastTradePriceUsd === null || v.usd === null) return { kind: "noPrice", text: t("deadTokens.held.noPrice") };
  if (v.fx === "fx_gap" || v.value === null) return { kind: "gap", text: t(short ? "deadTokens.value.fxGapShort" : "deadTokens.value.fxGap", { fiat: v.fiat.toUpperCase() }) };
  return { kind: "value", text: formatMoney(v.value, v.fiat) };
}

/** "$0.00001331 per token (USD)": the stored unit price, never converted (it is the fact CoinGecko states). */
export function priceText(priceUsd: string): string {
  return t("deadTokens.record.price", { price: formatUnitPrice(priceUsd, "usd") });
}

/** How the value was worked out: only the steps actually taken (the price's source; the FX step only outside USD). */
export function valueBasis(source: NonNullable<DeadRecordRow["lastTradePriceSource"]>, fiat: string): string {
  return t("deadTokens.record.valueBasis", { source, fx: fiat, fiat: fiat.toUpperCase() });
}

/** The label of where the price comes from. */
export function priceSourceLabel(source: NonNullable<DeadRecordRow["lastTradePriceSource"]>): string {
  return t(source === "trade" ? "deadTokens.record.priceSource.trade" : "deadTokens.record.priceSource.dayClose");
}

/** "Amount held: 1 token" / "1,234.5 tokens" / "None" under a value; null when it is not known. */
export function heldAmountLine(held: { raw: string; decimals: number } | null | undefined): string | null {
  const h = heldView(held);
  return h.known ? t("deadTokens.value.held", { amount: h.text }) : null;
}

/** A decimal string of a held amount, for tests and the print view. */
export const heldDecimal = (held: { raw: string; decimals: number }): string => formatRawAmount(held.raw, held.decimals);

export interface SeriesPoint {
  day: string;
  /** Decimal string as stored. */
  volume: string;
}

/** The stored daily series, oldest first, days with a volume only. */
export function seriesPoints(series: DeadRecordRow["liquiditySeries"]): SeriesPoint[] {
  return series.filter((p) => p.volumeUsd !== null).map((p) => ({ day: p.day, volume: p.volumeUsd as string }));
}

// CoinGecko API reference pages, by endpoint shape (checked 2026-12-07: each answers 200).
const DOCS = "https://docs.coingecko.com/reference";
const ENDPOINT_DOCS: readonly [RegExp, string][] = [
  [/\/tokens\/multi\/[^/]+$/, `${DOCS}/tokens-data-contract-addresses`],
  [/\/tokens\/[^/]+\/pools$/, `${DOCS}/top-pools-contract-address`],
  [/\/tokens\/[^/]+\/info$/, `${DOCS}/token-info-contract-address`],
  [/\/pools\/[^/]+\/ohlcv\/[a-z]+$/, `${DOCS}/pool-ohlcv-contract-address`],
  [/\/pools\/[^/]+\/trades\/range$/, `${DOCS}/pool-trades-contract-address-range`],
  [/\/pools\/[^/]+$/, `${DOCS}/pool-address`],
];

/** The reference page describing what a CoinGecko endpoint returns, or null for an endpoint not listed. */
export function endpointDocs(endpoint: string): string | null {
  return ENDPOINT_DOCS.find(([re]) => re.test(endpoint))?.[1] ?? null;
}

const ADDRESS = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

/** `GET /onchain/…/tokens/6dY1p8…a4pump/pools?include_inactive_source=true`, addresses shortened for display. */
export function requestDisplay(r: Pick<StoredReceipt, "endpoint" | "params">): { full: string; display: string } {
  const query = new URLSearchParams(Object.entries(r.params).map(([k, v]) => [k, String(v)])).toString();
  const full = `GET ${r.endpoint}${query ? `?${query}` : ""}`;
  return { full, display: full.replace(/,/g, ", ").replace(ADDRESS, (a) => shortenMiddle(a, 4)) };
}

export interface PublicPage {
  label: string;
  url: string;
}

export interface FactSourceView {
  receiptId: number;
  request: { full: string; display: string };
  docsUrl: string | null;
  fetchedAt: string;
  /** SHA-256 of the response body (the body itself is never stored). */
  responseSha256: string;
  pages: PublicPage[];
}

export interface FactView {
  fact: RecordFact;
  /** True when CoinGecko returned nothing for this fact (it is in `record_coverage`). */
  gap: boolean;
  sources: FactSourceView[];
}

const PAGE_LABEL: Record<string, string> = {
  "GeckoTerminal token": "deadTokens.record.source.geckoTerminalToken",
  "GeckoTerminal pool": "deadTokens.record.source.geckoTerminalPool",
  CoinGecko: "deadTokens.record.source.coinGecko",
};

/** The public pages of a receipt; a `tokens/multi` receipt names several tokens, so it links this token's page. */
function publicPages(r: StoredReceipt, mint: string): PublicPage[] {
  const stored = r.publicLinks.map((l) => ({ label: t(PAGE_LABEL[l.label] ?? "deadTokens.record.source.geckoTerminalToken"), url: l.url }));
  if (stored.length > 0) return stored;
  return [{ label: t("deadTokens.record.source.geckoTerminalToken"), url: `https://www.geckoterminal.com/solana/tokens/${mint}` }];
}

/** Each fact with the CoinGecko requests behind it, or marked as a gap. */
export function factViews(row: Pick<DeadRecordRow, "mint" | "factReceipts" | "recordCoverage">, receipts: readonly StoredReceipt[]): FactView[] {
  const byId = new Map(receipts.map((r) => [r.id, r]));
  return FACT_ORDER.map((fact) => {
    const ids = row.factReceipts[fact] ?? [];
    const sources = ids.flatMap((id) => {
      const r = byId.get(id);
      if (!r) return [];
      return [{
        receiptId: id, request: requestDisplay(r), docsUrl: endpointDocs(r.endpoint), fetchedAt: r.fetchedAt.toISOString(), responseSha256: r.responseSha256, pages: publicPages(r, row.mint),
      }];
    });
    return { fact, gap: row.recordCoverage.includes(fact) || sources.length === 0, sources };
  });
}

export interface SourceView extends FactSourceView {
  /** 1-based number the facts cite (`[1]`). */
  n: number;
  /** The facts this request backs, in FACT_ORDER. */
  facts: RecordFact[];
}

/** Each CoinGecko request behind the record once, numbered, with the facts it backs (a request often backs several). */
export function sourceViews(facts: readonly FactView[]): SourceView[] {
  const byId = new Map<number, SourceView>();
  for (const f of facts) {
    for (const s of f.sources) {
      const seen = byId.get(s.receiptId) ?? { ...s, n: byId.size + 1, facts: [] };
      seen.facts.push(f.fact);
      byId.set(s.receiptId, seen);
    }
  }
  return [...byId.values()];
}

/** True when this fact is a coverage gap for the row. */
export const isGap = (row: Pick<DeadRecordRow, "recordCoverage">, fact: RecordFact): boolean => row.recordCoverage.includes(fact);
