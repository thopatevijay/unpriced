// Koinly Custom Prices (M3-03, ADR 0007): one `Date,Rate,Source` file per token, built from the user's own priced
// events only (never a price series). Pure (ADR 0001).
//
// Koinly behaviour, observed by the owner on 2026-12-05 (docs/evidence/koinly-custom-prices.md, M0-06 comment on #30):
// - Matching rule is **previous**: Koinly uses the most recent custom price at or before each transaction (a step
//   function, not nearest, not interpolated, §1). So every priced event gets its own row at its own block time.
// - **One duplicate timestamp rejects the whole file** (§4). Rows are made unique per second: a row whose second is
//   already taken by the same rate is merged; a different rate moves to the next free second (+1 s, cascading, so a
//   shifted row never lands on another row's second).
// - SOL, USDC and USDT are not exported: Koinly prices them itself (§6).
// Cells go through the shared CSV guard (csv.ts, M3-04). Lines end in LF, not toCsv's CRLF: the ticket's gate reads
// the header with `head -1 | grep -qx 'Date,Rate,Source'`, which a trailing CR would fail.
import { formatRawAmount } from "../amount";
import { addDecimal, canonicalDecimal, compareDecimal, mulDecimal } from "../decimal";
import { isReferenceMint } from "../pricing/reference-assets";
import type { PriceTier } from "../pricing/types";
import { ATTRIBUTION, csvField, num, utcDateTime } from "./csv";

export const KOINLY_HEADER = ["Date", "Rate", "Source"] as const;

/** One token movement of the scan with its price assignment. */
export interface KoinlyLegInput {
  mint: string;
  /** Sanitised display symbol (identify by mint; the symbol is only a label). */
  symbol: string | null;
  signature: string;
  ixIndex: number;
  n: number;
  blockTime: Date;
  rawAmount: string;
  decimals: number;
  tier: PriceTier;
  /** USD per whole token, plain decimal; null for `needs_review`. */
  usdUnitPrice: string | null;
  /** The receipt's first public link (pool, coin or transaction page). */
  receiptLink: string | null;
}

export interface KoinlyRow {
  date: string;
  rate: string;
  source: string;
}

export interface KoinlyToken {
  mint: string;
  symbol: string | null;
  /** Rows in the token's file. */
  rows: number;
  /** Sum of amount × USD unit price over the token's priced movements. */
  valueUsd: string;
  /** The token's `needs_review` movements, not in the file. */
  needsReview: number;
}

export interface KoinlyIndex {
  /** Tokens with at least one row, by value at stake descending (then mint). */
  tokens: KoinlyToken[];
  /** `needs_review` movements of exported-kind tokens, left out of every file. */
  excluded: number;
}

type Priced = KoinlyLegInput & { usdUnitPrice: string; receiptLink: string };

const isExportable = (l: KoinlyLegInput): boolean => !isReferenceMint(l.mint);
const isPriced = (l: KoinlyLegInput): l is Priced => l.tier !== "needs_review" && l.usdUnitPrice !== null && l.receiptLink !== null;

/** `YYYY-MM-DD HH:mm:ss` in UTC, from whole seconds since the epoch. */
export const koinlyDate = (epochSeconds: number): string => utcDateTime(new Date(epochSeconds * 1000));

const byTime = (a: KoinlyLegInput, b: KoinlyLegInput): number =>
  a.blockTime.getTime() - b.blockTime.getTime() || (a.signature < b.signature ? -1 : a.signature > b.signature ? 1 : 0) || a.ixIndex - b.ixIndex || a.n - b.n;

/** The rows of one token's file, oldest first, at most one per second. */
export function koinlyRows(legs: readonly KoinlyLegInput[], mint: string): KoinlyRow[] {
  const priced = legs.filter((l): l is Priced => l.mint === mint && isExportable(l) && isPriced(l)).sort(byTime);
  const rows: KoinlyRow[] = [];
  let last: { second: number; ownSecond: number; rate: string } | null = null;
  for (const leg of priced) {
    const ownSecond = Math.floor(leg.blockTime.getTime() / 1000);
    const rate = canonicalDecimal(leg.usdUnitPrice);
    if (last && last.ownSecond === ownSecond && last.rate === rate) continue;
    const second: number = last && last.second >= ownSecond ? last.second + 1 : ownSecond;
    rows.push({ date: koinlyDate(second), rate, source: `${ATTRIBUTION} · ${leg.tier} · ${leg.receiptLink}` });
    last = { second, ownSecond, rate };
  }
  return rows;
}

/** One token's Custom Prices CSV: the header, then one LF-terminated line per row. */
export function koinlyCsv(legs: readonly KoinlyLegInput[], mint: string): string {
  const rows = koinlyRows(legs, mint).map((r) => [csvField(r.date), csvField(num(r.rate)), csvField(r.source)]);
  return [KOINLY_HEADER.map(csvField), ...rows].map((cells) => cells.join(",")).join("\n") + "\n";
}

/** The upload list: one entry per token with a file, by USD value at stake descending. */
export function koinlyIndex(legs: readonly KoinlyLegInput[]): KoinlyIndex {
  const byMint = new Map<string, KoinlyLegInput[]>();
  for (const l of legs.filter(isExportable)) byMint.set(l.mint, [...(byMint.get(l.mint) ?? []), l]);
  let excluded = 0;
  const tokens: KoinlyToken[] = [];
  for (const [mint, group] of byMint) {
    const needsReview = group.filter((l) => l.tier === "needs_review").length;
    excluded += needsReview;
    const rows = koinlyRows(group, mint).length;
    if (rows === 0) continue;
    const valueUsd = group
      .filter(isPriced)
      .reduce((sum, l) => addDecimal(sum, mulDecimal(formatRawAmount(l.rawAmount, l.decimals), l.usdUnitPrice)), "0");
    tokens.push({ mint, symbol: group.find((l) => l.symbol)?.symbol ?? null, rows, valueUsd, needsReview });
  }
  tokens.sort((a, b) => compareDecimal(b.valueUsd, a.valueUsd) || (a.mint < b.mint ? -1 : 1));
  return { tokens, excluded };
}

/** `unpriced-<symbol>-<mint8>.csv`: the symbol reduced to `[A-Za-z0-9]` ("token" when nothing is left). */
export function koinlyFileName(mint: string, symbol: string | null): string {
  const safe = (symbol ?? "").normalize("NFKD").replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "token";
  return `unpriced-${safe}-${mint.slice(0, 8)}.csv`;
}
