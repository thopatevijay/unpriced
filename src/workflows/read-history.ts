// The scan's `read` work (M1-03, ADR 0004): pre-flight count, then the wallet's history oldest-first,
// one checkpointed page at a time. One call = one chunk of at most `budgetMs` (~240 s); the workflow
// calls it again (a new step) until it reports `done`. Every page commits its events, legs, cursor and
// counters in one statement, so a killed chunk resumes at the next unread page and never re-reads one.
import type { Logger } from "pino";
import {
  commitReadPage,
  finishRead,
  getReadState,
  minEventSlot,
  savePreflight,
  type AnyDb,
  type ReadState,
} from "@/adapters/db";
import { HeliusError, type GtfaFilters, type HeliusHistoryClient } from "@/adapters/helius/client";
import {
  decideCoverage,
  type CoverageDecision,
  formatPosition,
  inWindow,
  parsePosition,
  planWindow,
  TRUNCATION_REASONS,
  type TruncationReason,
  type TxPosition,
} from "@/core/ledger/coverage";
import { normalise, NormaliseError } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";

export const READ_CHUNK_BUDGET_MS = 240_000;
/** No new page starts with less than this left in the chunk (one call's timeout plus a retry). */
const PAGE_RESERVE_MS = 60_000;
export const PAGE_LIMIT = 1000;

export interface ReadDeps {
  db: AnyDb;
  client: HeliusHistoryClient;
  log: Logger;
  maxTransactions: number;
  budgetMs?: number;
  pageLimit?: number;
  now?: () => number;
}

export interface ReadChunkResult {
  done: boolean;
  pages: number;
  stored: number;
  credits: number;
}

/** Thrown when another writer committed first; the step retries from the stored state. */
export class ConcurrentReadError extends Error {
  override name = "ConcurrentReadError";
  constructor() {
    super("concurrent_update");
  }
}

/**
 * Runs one chunk of the read. `lastChunk`: no further read step is allowed (per-scan step ceiling), so
 * an unfinished read ends here as `truncated(step_ceiling)`.
 */
export async function runReadChunk(deps: ReadDeps, scanId: string, lastChunk: boolean): Promise<ReadChunkResult> {
  const now = deps.now ?? Date.now;
  const deadline = now() + (deps.budgetMs ?? READ_CHUNK_BUDGET_MS);
  const out: ReadChunkResult = { done: false, pages: 0, stored: 0, credits: 0 };
  let state = await mustState(deps.db, scanId);
  if (state.phase === "done") return { ...out, done: true };
  if (state.phase === "preflight") {
    out.credits += await preflight(deps, scanId, state.wallet);
    state = await mustState(deps.db, scanId);
    if (state.txTotal === 0) return { ...out, done: await finish(deps, scanId, state, null) };
  }
  for (;;) {
    // At least one page per chunk, so every read step makes progress.
    if (out.pages > 0 && deadline - now() < Math.min(PAGE_RESERVE_MS, deps.budgetMs ?? READ_CHUNK_BUDGET_MS)) break;
    const page = await readPage(deps, scanId, state);
    out.pages += 1;
    out.credits += page.credits;
    out.stored += page.stored;
    if (page.done) return { ...out, done: true };
    state = await mustState(deps.db, scanId);
  }
  if (!lastChunk) return out;
  deps.log.warn({ txRead: state.txRead, txTotal: state.txTotal }, "read stopped at the step ceiling");
  await finishRead(deps.db, scanId, decideCoverage({ truncated: "step_ceiling", minSlot: null }));
  return { ...out, done: true };
}

async function mustState(db: AnyDb, scanId: string): Promise<ReadState> {
  const state = await getReadState(db, scanId);
  if (!state) throw new Error("scan_not_found");
  return state;
}

/** Counts the wallet's transactions newest-first (signatures mode), stopping once past the cap. */
async function preflight(deps: ReadDeps, scanId: string, wallet: string): Promise<number> {
  const seen: TxPosition[] = [];
  let token: string | null = null;
  let credits = 0;
  let calls = 0;
  do {
    const page = await deps.client.signatures(wallet, {
      sortOrder: "desc",
      limit: PAGE_LIMIT,
      paginationToken: token,
      filters: { tokenAccounts: "balanceChanged" },
    });
    calls += 1;
    credits += page.credits;
    for (const s of page.data) seen.push({ slot: s.slot, transactionIndex: s.transactionIndex });
    token = page.paginationToken;
  } while (token !== null && seen.length <= deps.maxTransactions);
  const window = planWindow(seen, deps.maxTransactions);
  const saved = await savePreflight(deps.db, scanId, {
    total: window.total,
    floor: window.floor && formatPosition(window.floor),
    ceiling: window.ceiling && formatPosition(window.ceiling),
    truncatedReason: window.truncated ? "tx_cap" : null,
    credits,
  });
  if (!saved) throw new ConcurrentReadError();
  deps.log.info({ counted: seen.length, total: window.total, truncated: window.truncated, calls, credits }, "pre-flight done");
  return credits;
}

function truncatedReasonOf(state: ReadState): TruncationReason | null {
  if (state.historyCoverage !== "truncated") return null;
  const r = state.historyCoverageReason;
  return (TRUNCATION_REASONS as readonly string[]).includes(r ?? "") ? (r as TruncationReason) : "rpc_error_range";
}

async function finish(deps: ReadDeps, scanId: string, state: ReadState, pageMin: number | null): Promise<boolean> {
  const decision = await finalDecision(deps.db, scanId, state, pageMin);
  await finishRead(deps.db, scanId, decision);
  deps.log.info({ ...decision, txRead: state.txRead, txTotal: state.txTotal }, "read done");
  return true;
}

function windowFilters(floor: TxPosition, ceiling: TxPosition): GtfaFilters {
  return { tokenAccounts: "balanceChanged", slot: { gte: floor.slot, lte: ceiling.slot } };
}

/** Reads, normalises and commits one page. A Helius failure ends the read as truncated(rpc_error_range). */
async function readPage(
  deps: ReadDeps,
  scanId: string,
  state: ReadState,
): Promise<{ done: boolean; credits: number; stored: number }> {
  if (!state.floor || !state.ceiling) throw new Error("read window missing after pre-flight");
  const floor = parsePosition(state.floor);
  const ceiling = parsePosition(state.ceiling);
  let events: WalletEvent[];
  let page;
  try {
    page = await deps.client.full(state.wallet, {
      sortOrder: "asc",
      limit: deps.pageLimit ?? PAGE_LIMIT,
      paginationToken: state.cursor,
      filters: windowFilters(floor, ceiling),
    });
    events = page.data.filter((tx) => inWindow(tx, floor, ceiling)).flatMap((tx) => normalise(tx, state.wallet));
  } catch (error) {
    if (!(error instanceof HeliusError) && !(error instanceof NormaliseError)) throw error;
    deps.log.warn({ err: error, cursor: state.cursor, txRead: state.txRead }, "history range unreadable; read truncated");
    await finishRead(deps.db, scanId, decideCoverage({ truncated: "rpc_error_range", minSlot: null }));
    return { done: true, credits: 0, stored: 0 };
  }
  const last = page.paginationToken === null;
  const pageMin = events.length ? Math.min(...events.map((e) => e.slot)) : null;
  const finishDecision = last ? await finalDecision(deps.db, scanId, state, pageMin) : null;
  const committed = await commitReadPage(deps.db, {
    scanId,
    prevCursor: state.cursor,
    nextCursor: page.paginationToken,
    events,
    credits: page.credits,
    finish: finishDecision,
  });
  if (!committed) throw new ConcurrentReadError();
  deps.log.info(
    { items: page.data.length, stored: events.length, txRead: committed.txRead, credits: page.credits, attempts: page.attempts, last },
    "history page committed",
  );
  if (finishDecision) deps.log.info({ ...finishDecision, txRead: committed.txRead, txTotal: state.txTotal }, "read done");
  return { done: last, credits: page.credits, stored: events.length };
}

async function finalDecision(db: AnyDb, scanId: string, state: ReadState, pageMin: number | null): Promise<CoverageDecision> {
  const stored = await minEventSlot(db, scanId);
  const minSlot = stored === null ? pageMin : pageMin === null ? stored : Math.min(stored, pageMin);
  return decideCoverage({ truncated: truncatedReasonOf(state), minSlot });
}
