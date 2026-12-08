// The scan state machine (architecture §2, ADR 0002). Pure: the workflow asks it before every write.
//
//   queued → reading → pricing → recording → complete | partial (M3-01: a recording request failed)
//   reading | pricing | recording → waiting_for_data → (back to the checkpointed running state)
//   any non-terminal state → failed (after the Workflow's retries are spent)
import type { ScanStatus } from "./types";

export const RUNNING_STATUSES = ["reading", "pricing", "recording"] as const satisfies readonly ScanStatus[];
export type RunningStatus = (typeof RUNNING_STATUSES)[number];

export const TERMINAL_STATUSES = ["complete", "partial", "failed"] as const satisfies readonly ScanStatus[];

/** The workflow's coarse steps and the status each one runs under. */
export const STEP_STATUS = { read: "reading", price: "pricing", record: "recording" } as const satisfies Record<
  string,
  RunningStatus
>;
export type ScanStep = keyof typeof STEP_STATUS;

const FORWARD: Readonly<Record<ScanStatus, readonly ScanStatus[]>> = {
  queued: ["reading"],
  reading: ["pricing"],
  pricing: ["recording"],
  recording: ["complete", "partial"],
  // Resumes at its checkpoint: the running state it was waiting in.
  waiting_for_data: RUNNING_STATUSES,
  complete: [],
  partial: [],
  failed: [],
};

export function isTerminal(status: ScanStatus): boolean {
  return (TERMINAL_STATUSES as readonly ScanStatus[]).includes(status);
}

export function isRunning(status: ScanStatus): status is RunningStatus {
  return (RUNNING_STATUSES as readonly ScanStatus[]).includes(status);
}

export function canTransition(from: ScanStatus, to: ScanStatus): boolean {
  if (to === "failed") return !isTerminal(from);
  if (to === "waiting_for_data") return isRunning(from);
  return FORWARD[from].includes(to);
}

export class IllegalTransitionError extends Error {
  override name = "IllegalTransitionError";
  constructor(
    readonly from: ScanStatus,
    readonly to: ScanStatus,
  ) {
    super(`illegal scan transition ${from} → ${to}`);
  }
}

/** Throws {@link IllegalTransitionError} unless `from → to` is legal. */
export function assertTransition(from: ScanStatus, to: ScanStatus): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}

/** The workflow step a non-terminal status belongs to (M4-08 failure tags); `queued` has not entered one yet. */
export function stepOfStatus(status: ScanStatus): ScanStep | "queued" | "finished" {
  if (status === "queued") return "queued";
  if (status === "reading") return "read";
  if (status === "pricing" || status === "waiting_for_data") return "price";
  if (status === "recording") return "record";
  return "finished";
}
