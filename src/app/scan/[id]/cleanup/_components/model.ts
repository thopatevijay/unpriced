// The cleanup screen's state (docs/design/screens/cleanup.md, M4-03): the plan load, the Simulate result, and each
// batch's signing state. Pure: a reducer plus the derived facts the view renders (what blocks signing, each
// account's status, progress). The controller (CleanupPage) runs the I/O and dispatches.
import type { BatchOutcome, PreparedBatch, SimulatedCleanup } from "@/adapters/solana/cleanup-run";
import { batchCandidates, type ChangedAccount, type CleanupPlanResponse, type CloseAccountPlan } from "@/core/cleanup";

export type BatchState = "waiting" | "signing" | "confirming" | "closed" | "rejected" | "failed" | "unconfirmed";

export interface BatchRow {
  batch: PreparedBatch;
  state: BatchState;
  signature: string | null;
}

export type LoadState = { status: "loading" } | { status: "error" } | { status: "ready"; data: CleanupPlanResponse };
export type SimState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "error" }
  | { status: "done"; rows: BatchRow[]; changed: ChangedAccount[]; failed: string[]; noFeeSol: boolean };

export interface CleanupModel {
  load: LoadState;
  sim: SimState;
  /** Accounts closed in this visit → the signature that closed them. Never retried. */
  closed: Record<string, string>;
}

export type Action =
  | { type: "loaded"; data: CleanupPlanResponse }
  | { type: "loadFailed" }
  | { type: "reload" }
  | { type: "simStart" }
  | { type: "simFailed" }
  | { type: "simDone"; result: SimulatedCleanup }
  | { type: "signStart"; index: number }
  | { type: "sent"; index: number; signature: string }
  | { type: "outcome"; index: number; outcome: BatchOutcome };

export const initialModel: CleanupModel = { load: { status: "loading" }, sim: { status: "idle" }, closed: {} };

function withRow(m: CleanupModel, index: number, patch: Partial<BatchRow>): CleanupModel {
  if (m.sim.status !== "done") return m;
  const rows = m.sim.rows.map((r, i) => (i === index ? { ...r, ...patch } : r));
  return { ...m, sim: { ...m.sim, rows } };
}

function applyOutcome(m: CleanupModel, index: number, outcome: BatchOutcome): CleanupModel {
  const signature = "signature" in outcome ? outcome.signature : null;
  const next = withRow(m, index, { state: outcome.status, signature });
  if (outcome.status !== "closed" || next.sim.status !== "done") return next;
  const closed = { ...next.closed };
  for (const a of next.sim.rows[index]!.batch.accounts) closed[a.address] = outcome.signature;
  return { ...next, closed };
}

export function reduce(m: CleanupModel, a: Action): CleanupModel {
  switch (a.type) {
    case "loaded":
      return { ...m, load: { status: "ready", data: a.data } };
    case "loadFailed":
      return { ...m, load: { status: "error" } };
    case "reload":
      return { ...m, load: { status: "loading" } };
    case "simStart":
      return { ...m, sim: { status: "running" } };
    case "simFailed":
      return { ...m, sim: { status: "error" } };
    case "simDone": {
      const rows = a.result.batches.map((batch): BatchRow => ({ batch, state: "waiting", signature: null }));
      return { ...m, sim: { status: "done", rows, changed: a.result.changed, failed: a.result.failed.map((f) => f.account.address), noFeeSol: a.result.noFeeSol } };
    }
    case "signStart":
      return withRow(m, a.index, { state: "signing" });
    case "sent":
      return withRow(m, a.index, { state: "confirming", signature: a.signature });
    case "outcome":
      return applyOutcome(m, a.index, a.outcome);
  }
}

/** The plan without the accounts already closed in this visit (a re-simulation starts from what is left). */
export function remainingPlan(plan: CloseAccountPlan, closed: Record<string, string>): CloseAccountPlan {
  const accounts = plan.accounts.filter((c) => !(c.address in closed));
  const totalLamports = accounts.reduce((t, c) => t + BigInt(c.lamports), 0n).toString();
  return { ...plan, accounts, totalLamports, batches: batchCandidates(accounts) };
}

export const rowsOf = (m: CleanupModel): BatchRow[] => (m.sim.status === "done" ? m.sim.rows : []);

/** The batch to sign next: the first one not closed, or null when none is left. */
export function nextBatchIndex(m: CleanupModel): number | null {
  const i = rowsOf(m).findIndex((r) => r.state !== "closed");
  return i < 0 ? null : i;
}

export interface WalletView {
  /** `unavailable` until the wallet client is ready (server render, first paint). */
  status: "unavailable" | "disconnected" | "connecting" | "connected";
  address: string | null;
  /** The connected wallet can sign and send a transaction itself (solana:signAndSendTransaction). */
  canSend: boolean;
}

export type SignBlock = "noFeeSol" | "connect" | "mismatch" | "cannotSend" | "simulate" | "offline" | "busy" | "stopped" | "done";

/** Why the Sign button is disabled, or null when the next batch may be signed. Wallet checks come first (ADR 0008). */
export function signBlock(m: CleanupModel, wallet: WalletView, online: boolean): SignBlock | null {
  const owner = m.load.status === "ready" ? m.load.data.plan.owner : null;
  // Nothing is signable until the wallet can pay the fee: say that, not a wallet step that would unlock nothing.
  if (m.sim.status === "done" && m.sim.noFeeSol && m.sim.rows.length === 0) return "noFeeSol";
  if (wallet.status !== "connected" || !wallet.address) return "connect";
  if (wallet.address !== owner) return "mismatch";
  if (!wallet.canSend) return "cannotSend";
  if (m.sim.status !== "done") return "simulate";
  if (!online) return "offline";
  const rows = m.sim.rows;
  if (rows.some((r) => r.state === "signing" || r.state === "confirming")) return "busy";
  if (rows.some((r) => r.state === "failed" || r.state === "unconfirmed")) return "stopped";
  return nextBatchIndex(m) === null ? "done" : null;
}

export type AccountStatus =
  | { kind: "planned" }
  | { kind: "ready"; simulated: string }
  | { kind: "changed" }
  | { kind: "closed"; signature: string }
  | { kind: "notClosed"; reason: NotClosedReason };

/** Why a simulated account is not closable: the wallet has no SOL for the fee, or the simulation failed. */
export type NotClosedReason = "noFeeSol" | "simFailed";

export function accountStatus(m: CleanupModel, address: string): AccountStatus {
  const signature = m.closed[address];
  if (signature) return { kind: "closed", signature };
  if (m.sim.status !== "done") return { kind: "planned" };
  if (m.sim.changed.some((c) => c.address === address)) return { kind: "changed" };
  const notClosed: AccountStatus = { kind: "notClosed", reason: m.sim.noFeeSol ? "noFeeSol" : "simFailed" };
  if (m.sim.failed.includes(address)) return notClosed;
  for (const r of m.sim.rows) {
    const simulated = r.batch.simulated[address];
    if (simulated !== undefined) return { kind: "ready", simulated };
  }
  return notClosed;
}

export interface Progress {
  /** Accounts in the plan (the denominator of "{closed} of {count}"). */
  count: number;
  closedCount: number;
  closedLamports: string;
}

export function progress(m: CleanupModel): Progress {
  const plan = m.load.status === "ready" ? m.load.data.plan : null;
  const closedAccounts = (plan?.accounts ?? []).filter((c) => c.address in m.closed);
  return {
    count: plan?.accounts.length ?? 0,
    closedCount: closedAccounts.length,
    closedLamports: closedAccounts.reduce((t, c) => t + BigInt(c.lamports), 0n).toString(),
  };
}

/** True while leaving the page would abandon batches (some signed, some not): the page asks the browser to confirm. */
export function midSequence(m: CleanupModel): boolean {
  const rows = rowsOf(m);
  return rows.some((r) => r.state !== "waiting") && rows.some((r) => r.state !== "closed");
}
