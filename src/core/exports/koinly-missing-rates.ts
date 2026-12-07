// M3-05: Koinly's "Missing prices" list, exported with "Bulk edit in Excel", read in the browser and matched to a
// scan's events. Pure: no framework, SDK, I/O or network (ADR 0001); the app runs it in a Web Worker.
//
// - The file is untrusted input. Only the 21-column bulk-edit header is accepted (research note §1b; no real export
//   was ever observed, M0-06). Files over 30 MiB or 100,000 rows are refused (Koinly exports at most 100,000).
// - Each row keeps three fields: `{ txHash, currency, date }`. Wallet IDs, amounts and descriptions are read past
//   and dropped here, so nothing else can leave this module.
// - The CSV reader below only splits text; it never evaluates a cell. A kept field that looks like a formula
//   (`=`, `+`, `-`, `@`, tab, CR) or fails its pattern is skipped with a reason, never kept.
// - Matching: by transaction signature first, then by currency (Koinly's "symbol + internal ID" cut to the symbol,
//   compared to the leg's symbol and mint). Koinly splits one transaction into several rows (M0-06 §6), so every
//   row is matched on its own.
import { z } from "zod";
import { sanitiseSymbol } from "../ledger/symbol";
import { isReferenceMint, SOL_MINT } from "../pricing/reference-assets";

/** The bulk-edit header, column for column. */
export const KOINLY_BULK_EDIT_HEADER = [
  "ID (read-only)", "Date (UTC)", "Type", "Tag", "From Wallet ID", "From Amount", "From Currency", "To Wallet ID",
  "To Amount", "To Currency", "Fee Amount", "Fee Currency", "Net Worth Amount", "Net Worth Currency",
  "Fee Worth Amount", "Fee Worth Currency", "Deleted", "TxSrc", "TxDest", "TxHash", "Description",
] as const;

/** 30 MiB: a 100,000-row export of real-length rows is ~25 MB, so the row cap is the binding limit (M3-08). */
export const KOINLY_MAX_BYTES = 30 * 1024 * 1024;
export const KOINLY_MAX_ROWS = 100_000;

/** One kept row: the transaction, the currency Koinly has no price for, and Koinly's UTC time. */
export interface KoinlyRow {
  txHash: string;
  currency: string;
  date: string;
}

export const SKIP_REASONS = ["no_tx_hash", "bad_tx_hash", "no_currency", "bad_currency", "bad_date", "formula", "deleted", "short_row"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export type KoinlyParseError = "not_koinly" | "too_large" | "empty";

export type KoinlyParseResult =
  | { ok: true; rows: KoinlyRow[]; read: number; skipped: Partial<Record<SkipReason, number>> }
  | { ok: false; error: KoinlyParseError };

const FORMULA_START = /^[=+\-@\t\r]/;
const BASE58_SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}/;
const SYMBOL = /^[A-Za-z0-9$._]{1,44}$/;

export const koinlyRowSchema = z.object({
  txHash: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/),
  currency: z.string().regex(SYMBOL),
  date: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/),
});

/** RFC 4180 rows with a cap: quoted fields, doubled quotes, CRLF, a leading BOM; blank lines dropped. Never evaluates. */
export function readCsv(text: string, maxRows: number): string[][] | "too_many" {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const end = () => {
    row.push(field);
    field = "";
    if (row.some((f) => f.trim() !== "")) rows.push(row);
    row = [];
    return rows.length > maxRows;
  };
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      if (end()) return "too_many";
    } else field += c;
  }
  return end() ? "too_many" : rows;
}

/** Koinly's currency cell ("BONK", "BONK;12345", "BONK (ID 99)") cut to its leading symbol. */
export function koinlySymbol(cell: string): string {
  return cell.trim().match(/^[^\s;,()|:]+/)?.[0] ?? "";
}

const REFERENCE_SYMBOLS = new Set(["SOL", "WSOL", "USDC", "USDT", "USD"]);
const isRefSymbol = (cell: string) => REFERENCE_SYMBOLS.has(koinlySymbol(cell).toUpperCase());

/** The side Koinly could not price: the one that is not SOL/USDC/USDT; From when both or neither are. */
function pickCurrency(from: string, to: string): string {
  if (from.trim() === "") return to;
  if (to.trim() === "") return from;
  return isRefSymbol(from) && !isRefSymbol(to) ? to : from;
}

const COL = Object.fromEntries(KOINLY_BULK_EDIT_HEADER.map((h, i) => [h, i])) as Record<(typeof KOINLY_BULK_EDIT_HEADER)[number], number>;

/** One data row → a kept row, or why it was skipped. Reads only TxHash, Date, From/To Currency and Deleted. */
export function keepRow(cells: readonly string[]): KoinlyRow | SkipReason {
  if (cells.length < KOINLY_BULK_EDIT_HEADER.length) return "short_row";
  if (/^(true|yes|1)$/i.test(cells[COL.Deleted]!.trim())) return "deleted";
  const hashCell = cells[COL.TxHash]!.trim();
  const currencyCell = pickCurrency(cells[COL["From Currency"]]!, cells[COL["To Currency"]]!).trim();
  const date = cells[COL["Date (UTC)"]]!.trim();
  if ([hashCell, currencyCell, date].some((v) => FORMULA_START.test(v))) return "formula";
  if (hashCell === "") return "no_tx_hash";
  if (currencyCell === "") return "no_currency";
  const txHash = hashCell.match(BASE58_SIG)?.[0];
  if (!txHash) return "bad_tx_hash";
  const row = koinlyRowSchema.safeParse({ txHash, currency: koinlySymbol(currencyCell), date });
  if (row.success) return row.data;
  const field = row.error.issues[0]?.path[0];
  return field === "currency" ? "bad_currency" : "bad_date";
}

const sameHeader = (h: readonly string[]) =>
  h.length === KOINLY_BULK_EDIT_HEADER.length && KOINLY_BULK_EDIT_HEADER.every((name, i) => h[i]!.trim() === name);

/** Parses a bulk-edit export. `byteLength` is the file's size (the text's UTF-8 length when not given). */
export function parseKoinlyMissingRates(text: string, byteLength?: number): KoinlyParseResult {
  const bytes = byteLength ?? new TextEncoder().encode(text).length;
  if (bytes > KOINLY_MAX_BYTES) return { ok: false, error: "too_large" };
  const table = readCsv(text, KOINLY_MAX_ROWS + 1);
  if (table === "too_many") return { ok: false, error: "too_large" };
  const [header, ...data] = table;
  if (!header) return { ok: false, error: "empty" };
  if (!sameHeader(header)) return { ok: false, error: "not_koinly" };
  const rows: KoinlyRow[] = [];
  const skipped: Partial<Record<SkipReason, number>> = {};
  for (const cells of data) {
    const kept = keepRow(cells);
    if (typeof kept === "string") skipped[kept] = (skipped[kept] ?? 0) + 1;
    else rows.push(kept);
  }
  return { ok: true, rows, read: data.length, skipped };
}

// ---------------------------------------------------------------------------------------------------------------
// Matching

/** A scan event as the matcher needs it (the app maps the events API to this). */
export interface MatchEvent {
  signature: string;
  ixIndex: number;
  spam: boolean;
  legs: ReadonlyArray<{ n: number; mint: string; symbol: string | null; role: string; tier: string | null; reason: string | null }>;
}

export const MATCH_STATUSES = ["matched", "already_priced", "needs_review", "unmatched"] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

/** Why a row landed where it did. `reason` carries the leg's review reason for `needs_review`. */
export type MatchReason =
  | "priced"
  | "reference_asset"
  | "review"
  | "tx_not_in_scan"
  | "currency_not_in_tx"
  | "spam"
  | "not_priced_yet";

export interface RowMatch {
  row: KoinlyRow;
  status: MatchStatus;
  why: MatchReason;
  /** The matched event and leg, when the signature and currency were found. */
  event?: { signature: string; ixIndex: number; n: number; mint: string; tier: string | null; reason: string | null; via: "currency" | "only_token" };
}

export interface MatchResult {
  rows: RowMatch[];
  counts: Record<MatchStatus, number>;
  /** Rows per reason, within each status. */
  reasons: Record<MatchStatus, Partial<Record<MatchReason | string, number>>>;
  /** `signature:ixIndex` of every event a row was matched to (all statuses but `unmatched`). */
  eventKeys: string[];
  /** Matched rows per token mint (the Custom Prices file that prices them, M3-03). */
  byMint: Record<string, number>;
}

export const eventKey = (signature: string, ixIndex: number): string => `${signature}:${ixIndex}`;

const legMatches = (currency: string, mint: string, symbol: string | null): boolean => {
  const c = currency.toUpperCase();
  if (mint.toUpperCase() === c) return true;
  const raw = symbol?.trim().toUpperCase();
  const clean = sanitiseSymbol(symbol)?.toUpperCase();
  return raw === c || clean === c || (c === "SOL" && mint === SOL_MINT);
};

type Found = { e: MatchEvent; leg: MatchEvent["legs"][number]; via: "currency" | "only_token" };

/**
 * The leg the row is about: one whose symbol or mint is the row's currency (trade legs first). Failing that, when
 * the transaction moved exactly one token other than SOL/USDC/USDT and that token has no symbol to compare (no
 * metadata), that token: Koinly then shows a symbol of its own, which can't be checked against the scan.
 */
function findLeg(events: readonly MatchEvent[], currency: string): Found | undefined {
  for (const tradeOnly of [true, false]) {
    for (const e of events) {
      const leg = e.legs.find((l) => (!tradeOnly || l.role === "trade") && legMatches(currency, l.mint, l.symbol));
      if (leg) return { e, leg, via: "currency" };
    }
  }
  if (REFERENCE_SYMBOLS.has(currency.toUpperCase())) return undefined;
  const tokens = events.flatMap((e) => e.legs.filter((l) => l.role === "trade" && !isReferenceMint(l.mint)).map((leg) => ({ e, leg })));
  const only = tokens[0];
  if (!only || new Set(tokens.map((x) => x.leg.mint)).size !== 1 || only.leg.symbol !== null) return undefined;
  return { ...only, via: "only_token" };
}

/** One row's status and reason. */
export function classifyRow(row: KoinlyRow, bySignature: ReadonlyMap<string, MatchEvent[]>): RowMatch {
  const events = bySignature.get(row.txHash);
  if (!events) return { row, status: "unmatched", why: "tx_not_in_scan" };
  const found = findLeg(events, row.currency);
  if (!found) return { row, status: "unmatched", why: "currency_not_in_tx" };
  const { e, leg, via } = found;
  const tier = leg.tier;
  const event = { signature: e.signature, ixIndex: e.ixIndex, n: leg.n, mint: leg.mint, tier, reason: leg.reason, via };
  if (e.spam) return { row, status: "unmatched", why: "spam", event };
  if (isReferenceMint(leg.mint)) return { row, status: "already_priced", why: "reference_asset", event };
  if (tier === null) return { row, status: "unmatched", why: "not_priced_yet", event };
  if (tier === "needs_review") return { row, status: "needs_review", why: "review", event };
  return { row, status: "matched", why: "priced", event };
}

/** Matches every row to the scan's events. Pure; the events are the scan's own, never sent anywhere. */
export function matchKoinlyRows(rows: readonly KoinlyRow[], events: readonly MatchEvent[]): MatchResult {
  const bySignature = new Map<string, MatchEvent[]>();
  for (const e of events) bySignature.set(e.signature, [...(bySignature.get(e.signature) ?? []), e]);
  const counts = { matched: 0, already_priced: 0, needs_review: 0, unmatched: 0 };
  const reasons: MatchResult["reasons"] = { matched: {}, already_priced: {}, needs_review: {}, unmatched: {} };
  const keys = new Set<string>();
  const byMint: Record<string, number> = {};
  const out = rows.map((row) => {
    const m = classifyRow(row, bySignature);
    counts[m.status] += 1;
    const why = m.status === "needs_review" ? (m.event?.reason ?? "review") : m.why;
    reasons[m.status][why] = (reasons[m.status][why] ?? 0) + 1;
    if (m.event && m.status !== "unmatched") keys.add(eventKey(m.event.signature, m.event.ixIndex));
    if (m.event && m.status === "matched") byMint[m.event.mint] = (byMint[m.event.mint] ?? 0) + 1;
    return m;
  });
  return { rows: out, counts, reasons, eventKeys: [...keys], byMint };
}
