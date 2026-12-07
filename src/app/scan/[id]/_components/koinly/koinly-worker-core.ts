// M3-05 / M3-08: what the Koinly Web Worker does, as plain functions (koinly.worker.ts only wires them to messages,
// so they are tested without a worker). Two requests, each answered once:
// - `parse`: the File is read and parsed here; the kept rows go back as ONE JSON string. A string is copied in one
//   piece, so the main thread never builds 100,000 row objects (and stores the string as it is).
// - `match`: the rows string and the scan's `MatchEvent[]` come in; `matchKoinlyRows` runs here, and only the match
//   result goes back: counts, reasons, event keys, rows per mint, the reference-only event keys and the unmatched
//   rows the panel lists (never the full `RowMatch[]`).
// Nothing here touches the network.
import { z } from "zod";
import {
  eventKey,
  KOINLY_MAX_BYTES,
  KOINLY_MAX_ROWS,
  koinlyRowSchema,
  matchKoinlyRows,
  parseKoinlyMissingRates,
  type KoinlyParseError,
  type MatchEvent,
  type MatchResult,
  type RowMatch,
  type SkipReason,
} from "@/core/exports/koinly-missing-rates";

export type WorkerRequest = { kind: "parse"; file: Blob } | { kind: "match"; rows: string; events: MatchEvent[] };

export type ParseReply =
  | { ok: true; rows: string; kept: number; read: number; skipped: Partial<Record<SkipReason, number>> }
  | { ok: false; error: KoinlyParseError | "read" };

/** The match result the main thread receives: everything but the matched rows themselves. */
export interface MatchSummary extends Omit<MatchResult, "rows"> {
  /** Rows not matched, with their reason (the panel's list). */
  unmatched: RowMatch[];
  /** Matched events whose every matched row is their SOL/USDC/USDT side. */
  refKeys: string[];
}

export type MatchReply = { ok: true; result: MatchSummary } | { ok: false; error: "rows" };

export async function handleParse(file: Blob): Promise<ParseReply> {
  if (file.size > KOINLY_MAX_BYTES) return { ok: false, error: "too_large" };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: "read" };
  }
  const r = parseKoinlyMissingRates(text, file.size);
  return r.ok ? { ok: true, rows: JSON.stringify(r.rows), kept: r.rows.length, read: r.read, skipped: r.skipped } : r;
}

/** Events every matched row of which is `already_priced` (the SOL/USDC/USDT side of the transaction). */
export function referenceOnlyKeys(rows: readonly RowMatch[]): Set<string> {
  const ref = new Set<string>();
  const other = new Set<string>();
  for (const r of rows) {
    if (!r.event || r.status === "unmatched") continue;
    const k = eventKey(r.event.signature, r.event.ixIndex);
    (r.status === "already_priced" ? ref : other).add(k);
  }
  return new Set([...ref].filter((k) => !other.has(k)));
}

export function summarise({ rows, ...rest }: MatchResult): MatchSummary {
  return { ...rest, unmatched: rows.filter((r) => r.status === "unmatched"), refKeys: [...referenceOnlyKeys(rows)] };
}

const rowsSchema = z.array(koinlyRowSchema).max(KOINLY_MAX_ROWS);

/** The rows string is re-checked here: it may come back from sessionStorage after a reload. */
export function handleMatch(rows: string, events: readonly MatchEvent[]): MatchReply {
  let parsed: z.infer<typeof rowsSchema>;
  try {
    const r = rowsSchema.safeParse(JSON.parse(rows));
    if (!r.success) return { ok: false, error: "rows" };
    parsed = r.data;
  } catch {
    return { ok: false, error: "rows" };
  }
  return { ok: true, result: summarise(matchKoinlyRows(parsed, events)) };
}

export async function handle(req: WorkerRequest): Promise<ParseReply | MatchReply> {
  return req.kind === "parse" ? handleParse(req.file) : handleMatch(req.rows, req.events);
}
