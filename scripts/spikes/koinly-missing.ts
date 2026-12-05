/**
 * M0-06: pure helpers behind count-koinly-missing.ts. Parse a Koinly CSV export, classify each row
 * by kind and count. Nothing here returns row contents: the result holds counts and column names
 * only, because a real export carries wallet IDs, signatures and descriptions that must stay local.
 *
 * Two header layouts are accepted (docs/research/notes/kickoff-tax-formats.md §1a, §1b):
 *   bulk-edit  "Bulk edit in Excel": ID (read-only), Date (UTC), Type, Tag, From Wallet ID,
 *              From Amount, From Currency, To Wallet ID, To Amount, To Currency, …, Deleted, TxHash
 *   universal  Date, Sent Amount, Sent Currency, Received Amount, Received Currency, …, TxHash
 */

export const KINDS = ['quote_token_swap', 'token_token_swap', 'receive', 'send', 'other'] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_LABEL: Record<Kind, string> = {
  quote_token_swap: 'SOL/USDC <-> token swap',
  token_token_swap: 'token <-> token swap',
  receive: 'airdrop / receive',
  send: 'send',
  other: 'other (transfer, same-currency, empty)',
};

/** Quote assets the ticket names (SOL/USDC); wSOL is SOL. Matched on the symbol Koinly shows. */
const QUOTES = new Set(['SOL', 'WSOL', 'USDC']);

export type Layout = 'bulk-edit' | 'universal';

type Columns = { type?: number; deleted?: number; sentAmt: number; sentCur: number; recvAmt: number; recvCur: number };

export type CountResult = {
  layout: Layout;
  header: string[];
  total: number;
  excludedDeleted: number;
  counts: Record<Kind, number>;
};

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF, a leading BOM. Blank lines are dropped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

const norm = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');

/** Finds the columns for either layout; throws with the missing column NAMES (never values). */
export function resolveColumns(header: string[]): { layout: Layout; cols: Columns } {
  const idx = (...names: string[]) => {
    const i = header.findIndex((h) => names.includes(norm(h)));
    return i === -1 ? undefined : i;
  };
  const type = idx('type');
  const deleted = idx('deleted');
  const bulk = { sentAmt: idx('from amount'), sentCur: idx('from currency'), recvAmt: idx('to amount'), recvCur: idx('to currency') };
  const uni = { sentAmt: idx('sent amount'), sentCur: idx('sent currency'), recvAmt: idx('received amount'), recvCur: idx('received currency') };
  for (const [layout, c] of [['bulk-edit', bulk], ['universal', uni]] as const) {
    if (c.sentAmt !== undefined && c.sentCur !== undefined && c.recvAmt !== undefined && c.recvCur !== undefined) {
      return { layout, cols: { type, deleted, sentAmt: c.sentAmt, sentCur: c.sentCur, recvAmt: c.recvAmt, recvCur: c.recvCur } };
    }
  }
  throw new Error(
    'unrecognised Koinly header: need From/To Amount + From/To Currency (bulk edit) or ' +
      'Sent/Received Amount + Sent/Received Currency (universal)',
  );
}

/** "SOL", "SOL;1234", "USDC (ID 99)" → the leading symbol, upper-cased. */
export function symbolOf(cell: string): string {
  return (cell.trim().match(/^[^\s;,()|:]+/)?.[0] ?? '').toUpperCase();
}

/** A leg exists when its amount has a non-zero digit and it names a currency. */
const leg = (amount: string, currency: string) => /[1-9]/.test(amount) && symbolOf(currency) !== '';

export function classify(type: string, sentAmt: string, sentCur: string, recvAmt: string, recvCur: string): Kind {
  const sent = leg(sentAmt, sentCur);
  const recv = leg(recvAmt, recvCur);
  if (/transfer/i.test(type)) return 'other';
  if (sent && recv) {
    const s = symbolOf(sentCur);
    const r = symbolOf(recvCur);
    if (s === r) return 'other';
    return QUOTES.has(s) !== QUOTES.has(r) ? 'quote_token_swap' : 'token_token_swap';
  }
  if (recv) return 'receive';
  if (sent) return 'send';
  return 'other';
}

const truthy = (v: string) => /^(true|yes|1)$/i.test(v.trim());

export function countRows(text: string): CountResult {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error('empty file');
  const { layout, cols } = resolveColumns(header);
  const counts = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>;
  let excludedDeleted = 0;
  for (const r of rows) {
    const at = (i: number | undefined) => (i === undefined ? '' : (r[i] ?? ''));
    if (truthy(at(cols.deleted))) { excludedDeleted++; continue; }
    counts[classify(at(cols.type), at(cols.sentAmt), at(cols.sentCur), at(cols.recvAmt), at(cols.recvCur))]++;
  }
  const total = KINDS.reduce((n, k) => n + counts[k], 0);
  return { layout, header: header.map((h) => h.trim()), total, excludedDeleted, counts };
}

/** The only text the CLI prints: layout, column names, counts and percentages. */
export function formatCounts(res: CountResult): string {
  const pct = (n: number) => (res.total === 0 ? '0.0' : ((100 * n) / res.total).toFixed(1));
  const lines = [
    `layout: ${res.layout}`,
    `columns: ${res.header.join(' | ')}`,
    `rows counted: ${res.total}`,
    `rows excluded (Deleted = true): ${res.excludedDeleted}`,
    '',
    'kind | count | percent',
    ...KINDS.map((k) => `${KIND_LABEL[k]} | ${res.counts[k]} | ${pct(res.counts[k])}%`),
  ];
  return lines.join('\n');
}
