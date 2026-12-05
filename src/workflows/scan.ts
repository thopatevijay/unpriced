// The scan job (ADR 0002): one Workflow run per scan, three coarse checkpointed steps.
// M1-02 builds the skeleton: each step only moves the state machine. M1-03 fills `read`, M2-06 `price`,
// M3-01 `record`. Each step reloads the scan from Postgres, so a retried or resumed step continues from
// what is stored, never from memory.
import { FatalError } from "workflow";
import { MAX_STEPS_PER_SCAN } from "@/core/scans/limits";
import { canTransition, STEP_STATUS, type ScanStep } from "@/core/scans/state";
import type { Scan } from "@/core/scans/types";

/** `scans.error_code` values this workflow writes. */
export const SCAN_FAILURE_CODES = ["scan_not_found", "step_ceiling", "illegal_transition", "step_failed"] as const;
export type ScanFailureCode = (typeof SCAN_FAILURE_CODES)[number];

export async function scanWorkflow(scanId: string): Promise<{ scanId: string; status: "complete" }> {
  "use workflow";
  try {
    // The read runs in as many chunks (steps) as it needs, within the per-scan step ceiling.
    let read = await readStep(scanId);
    while (!read.done) read = await readStep(scanId);
    await priceStep(scanId);
    await recordStep(scanId);
  } catch (error) {
    await failStep(scanId, failureCode(error));
    throw error;
  }
  return { scanId, status: "complete" };
}

/** Steps kept back for `price` and `record`: the read may use the rest of the ceiling. */
export const STEPS_RESERVED_AFTER_READ = 2;

export async function readStep(scanId: string): Promise<{ done: boolean }> {
  "use step";
  const scan = await enterStep(scanId, "read");
  const { getDb, scanLogger } = await stepDeps();
  const { runReadChunk, readDepsFromEnv } = await import("./read-step-deps");
  const log = scanLogger(scanId, "read");
  const lastChunk = scan.counters.stepCount >= MAX_STEPS_PER_SCAN - STEPS_RESERVED_AFTER_READ;
  const result = await runReadChunk(readDepsFromEnv(getDb(), log), scanId, lastChunk);
  log.info({ ...result, stepCount: scan.counters.stepCount, lastChunk }, "read chunk finished");
  return { done: result.done };
}

export async function priceStep(scanId: string): Promise<void> {
  "use step";
  await enterStep(scanId, "price");
  // M2-06: price the legs here.
}

export async function recordStep(scanId: string): Promise<void> {
  "use step";
  const scan = await enterStep(scanId, "record");
  // M3-01: build the dead-token records here, before the scan completes.
  const { advanceScan, getDb, scanLogger } = await stepDeps();
  const done = await advanceScan(getDb(), {
    id: scanId,
    from: scan.status,
    fromStepCount: scan.counters.stepCount,
    to: "complete",
    countStep: false,
  });
  if (!done) throw new Error("concurrent_update");
  scanLogger(scanId, "record").info({ status: "complete", stepCount: done.counters.stepCount }, "scan complete");
}

export async function failStep(scanId: string, code: ScanFailureCode): Promise<void> {
  "use step";
  const { failScan, getDb, scanLogger } = await stepDeps();
  const failed = await failScan(getDb(), scanId, code);
  scanLogger(scanId, "fail").warn({ errorCode: code, updated: Boolean(failed) }, "scan failed");
}

// Imported inside steps: the workflow sandbox bundle must not pull in the database driver or pino.
async function stepDeps() {
  const [{ getDb }, db, { scanLogger }] = await Promise.all([
    import("@/db/client"),
    import("@/adapters/db"),
    import("@/adapters/logging/logger"),
  ]);
  return { getDb, scanLogger, ...db };
}

/**
 * Loads the scan, enforces the per-scan step ceiling, and moves it into the step's running status with
 * `step_count + 1` in one conditional UPDATE. A retry of the same step finds the status already set
 * and only counts the step again.
 */
async function enterStep(scanId: string, step: ScanStep): Promise<Scan> {
  const { advanceScan, getDb, getScan, scanLogger } = await stepDeps();
  const db = getDb();
  const log = scanLogger(scanId, step);
  const scan = await getScan(db, scanId);
  if (!scan) throw new FatalError("scan_not_found");
  if (scan.counters.stepCount >= MAX_STEPS_PER_SCAN) throw new FatalError("step_ceiling");
  const to = STEP_STATUS[step];
  if (scan.status !== to && !canTransition(scan.status, to)) {
    log.error({ from: scan.status, to }, "illegal scan transition");
    throw new FatalError("illegal_transition");
  }
  const next = await advanceScan(db, {
    id: scanId,
    from: scan.status,
    fromStepCount: scan.counters.stepCount,
    to,
    countStep: true,
  });
  // Another writer moved the scan between our read and write: retry the step from the stored state.
  if (!next) throw new Error("concurrent_update");
  log.info({ from: scan.status, status: to, stepCount: next.counters.stepCount }, "step entered");
  return next;
}

function failureCode(error: unknown): ScanFailureCode {
  // Duck-typed: the workflow body runs in a VM, so a step's rehydrated error is not `instanceof` our Error.
  const raw = typeof error === "object" && error !== null ? (error as { message?: unknown }).message : undefined;
  const message = typeof raw === "string" ? raw : "";
  return (SCAN_FAILURE_CODES as readonly string[]).find((code) => message.includes(code)) as
    | ScanFailureCode
    | undefined ?? "step_failed";
}
