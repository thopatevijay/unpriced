// The shared CSV writer for every export (M3-04; M3-03's Koinly Custom Prices reuses it: one guard only).
// Pure: no framework, SDK or I/O (ADR 0001).
//
// - RFC 4180: fields holding a comma, a double quote, CR or LF are quoted, quotes doubled; lines end in CRLF.
// - Formula-injection guard (OWASP "CSV Injection"): every TEXT cell starting with `=`, `+`, `-`, `@`, a tab or
//   a CR gets a leading `'`, so a spreadsheet shows it as text instead of running it. Token metadata is
//   attacker-controlled (`=HYPERLINK("http://x")` as a symbol), so the guard runs on every text cell, headers
//   included. Numbers are a separate typed cell (`num`), checked to be a plain decimal, so a negative number is
//   never prefixed. A lone `-` (KoinX's "no value" placeholder) is not a formula and is left as is.
// - Symbols arrive already sanitised (src/core/ledger/symbol.ts; M4-04 hardens the sanitiser). The guard is the
//   last line, not the only one.

/** The attribution every export carries (in a column, a field, or the file name). */
export const ATTRIBUTION = "Data by CoinGecko API";

/** A number cell: a plain decimal string, optionally negative. Never guarded. */
export interface CsvNumber {
  readonly num: string;
}

/** A text cell (guarded), a number cell, or an empty cell. */
export type CsvCell = string | CsvNumber | null;

const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

/** A typed number cell. Throws on anything but a plain decimal (no exponent, no symbol, no spaces). */
export function num(value: string): CsvNumber {
  if (!PLAIN_NUMBER.test(value)) throw new RangeError(`not a plain decimal: ${JSON.stringify(value)}`);
  return { num: value };
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** The text with a leading `'` when a spreadsheet could read it as a formula. */
export function guardText(text: string): string {
  return FORMULA_START.test(text) && text !== "-" ? `'${text}` : text;
}

const NEEDS_QUOTES = /[",\r\n]/;

/** One field: guarded when text, quoted per RFC 4180 when needed. */
export function csvField(cell: CsvCell): string {
  if (cell === null) return "";
  const text = typeof cell === "string" ? guardText(cell) : cell.num;
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A whole CSV document: header line, then one line per row, CRLF line endings (RFC 4180). */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const width = header.length;
  for (const [i, row] of rows.entries()) {
    if (row.length !== width) throw new RangeError(`row ${i} has ${row.length} cells, header has ${width}`);
  }
  return [header, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/** The public link to one leg's receipt (the fix list opens its drawer from `?receipt=<legId>`, M2-07). */
export function receiptUrl(origin: string, scanId: string, legId: number): string {
  return `${origin.replace(/\/+$/, "")}/scan/${encodeURIComponent(scanId)}?receipt=${legId}`;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** `YYYY-MM-DD HH:MM:SS` in UTC (KoinX, the checklist, Koinly). */
export function utcDateTime(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** `MM/DD/YYYY HH:MM:SS` in UTC (Awaken). */
export function usDateTime(d: Date): string {
  return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** A file-name-safe fragment: letters, digits, `-` and `_` only. */
export function fileSafe(text: string): string {
  return text.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "x";
}
