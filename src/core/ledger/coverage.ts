// History coverage (M1-03). Pure. Coverage gaps are shown to the user, never hidden:
//   complete       every transaction the source returns for the wallet was read
//   pre_2022_gap   the wallet has activity before slot 111,491,819 (Dec 2022), where Helius'
//                  `tokenAccounts` filter is unsupported: token-account-only transactions there are invisible
//   truncated      the read stopped early; the reason says why (tx_cap, step_ceiling, rpc_error_range)
import type { HistoryCoverage } from "../scans/types";

/** First slot with token-balance owner metadata (docs/evidence/helius-gtfa.md §4). */
export const PRE_2022_SLOT = 111_491_819;

/** Default `SCAN_MAX_TRANSACTIONS`: the pre-flight reads at most this many (newest) transactions. */
export const DEFAULT_MAX_TRANSACTIONS = 20_000;

export const TRUNCATION_REASONS = ["tx_cap", "step_ceiling", "rpc_error_range"] as const;
export type TruncationReason = (typeof TRUNCATION_REASONS)[number];

export interface CoverageDecision {
  coverage: HistoryCoverage;
  reason: string | null;
}

/**
 * The final coverage of a finished read. A truncation wins over the pre-2022 gap: a truncated read did
 * not reach the oldest history, so whether a gap exists there is unknown.
 */
export function decideCoverage(input: { truncated: TruncationReason | null; minSlot: number | null }): CoverageDecision {
  if (input.truncated) return { coverage: "truncated", reason: input.truncated };
  if (input.minSlot !== null && input.minSlot < PRE_2022_SLOT) return { coverage: "pre_2022_gap", reason: "pre_2022_slot" };
  return { coverage: "complete", reason: null };
}

/** A transaction's place in history: slot, then index within the block. */
export interface TxPosition {
  slot: number;
  transactionIndex: number;
}

export function formatPosition(p: TxPosition): string {
  return `${p.slot}:${p.transactionIndex}`;
}

export function parsePosition(raw: string): TxPosition {
  const m = /^(\d+):(\d+)$/.exec(raw);
  if (!m) throw new RangeError(`not a <slot>:<transactionIndex> position: ${JSON.stringify(raw)}`);
  // Positions, not amounts: both fit in a safe integer. Parsed with `Number.parseInt` so the M2-01 AC4
  // gate (no float parsing anywhere in src/core/ledger) holds.
  return { slot: Number.parseInt(m[1] ?? "", 10), transactionIndex: Number.parseInt(m[2] ?? "", 10) };
}

export function comparePositions(a: TxPosition, b: TxPosition): number {
  return a.slot - b.slot || a.transactionIndex - b.transactionIndex;
}

/** The pre-flight's result: how many transactions to read, and the inclusive window that holds them. */
export interface ReadWindow {
  /** Transactions the read will store (min(count, cap)). */
  total: number;
  /** Oldest included transaction; null when the wallet has none. */
  floor: TxPosition | null;
  /** Newest included transaction (fixes the window against transactions that land during the scan). */
  ceiling: TxPosition | null;
  truncated: boolean;
}

/**
 * Plans the read from the pre-flight's signatures, NEWEST FIRST. Over the cap, the window is the newest
 * `cap` transactions; `seen` may stop at cap + 1 (the pre-flight need not count further).
 */
export function planWindow(newestFirst: readonly TxPosition[], cap: number): ReadWindow {
  if (!Number.isSafeInteger(cap) || cap < 1) throw new RangeError(`invalid cap ${cap}`);
  const truncated = newestFirst.length > cap;
  const included = truncated ? newestFirst.slice(0, cap) : newestFirst;
  return {
    total: included.length,
    floor: included.at(-1) ?? null,
    ceiling: included[0] ?? null,
    truncated,
  };
}

export function inWindow(p: TxPosition, floor: TxPosition, ceiling: TxPosition): boolean {
  return comparePositions(p, floor) >= 0 && comparePositions(p, ceiling) <= 0;
}
