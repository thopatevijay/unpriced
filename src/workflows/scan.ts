// The scan job (ADR 0002): one Workflow run per scan, three coarse checkpointed steps.
// M1-02 builds the skeleton: each step only moves the state machine. M1-03 fills `read`, M2-06 `price`,
// M3-01 `record`. Each step reloads the scan from Postgres, so a retried or resumed step continues from
// what is stored, never from memory.
import { FatalError, sleep } from "workflow";
import { MAX_STEPS_PER_SCAN } from "@/core/scans/limits";
import type { Logger } from "pino";
import { waitingTooLong } from "@/core/scans/slo";
import { canTransition, STEP_STATUS, stepOfStatus, type ScanStep } from "@/core/scans/state";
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
    await priceAll(scanId);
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

/** Longest wait after an open breaker; the wait doubles per consecutive park, from the breaker's retry time. */
export const MAX_PRICE_WAIT_MS = 300_000;

/**
 * Runs price chunks until pricing is done (M2-06). An open breaker parks the scan in `waiting_for_data`; it
 * resumes at the checkpoint after a durable sleep with backoff. A price step that still fails after its retries
 * does not fail the scan: `priceFallbackStep` marks every leg without an assignment needs_review `budget`.
 */
async function priceAll(scanId: string): Promise<void> {
  try {
    let parks = 0;
    let price = await priceStep(scanId);
    while (!price.done) {
      if (price.waitMs !== null) {
        parks += 1;
        await sleep(Math.min(MAX_PRICE_WAIT_MS, price.waitMs * 2 ** (parks - 1)));
      }
      price = await priceStep(scanId);
    }
  } catch (error) {
    const code = failureCode(error);
    if (code === "scan_not_found" || code === "illegal_transition") throw error;
    await priceFallbackStep(scanId);
  }
}

export async function priceStep(scanId: string): Promise<{ done: boolean; waitMs: number | null }> {
  "use step";
  const scan = await enterStep(scanId, "price");
  const { advanceScan, endWaitingSpell, getDb, getScan, scanLogger } = await stepDeps();
  const { priceDepsFromEnv, runPriceChunk } = await import("./price-step-deps");
  const db = getDb();
  const log = scanLogger(scanId, "price");
  const started = Date.now();
  // The record step needs the last step under the ceiling.
  const lastChunk = scan.counters.stepCount >= MAX_STEPS_PER_SCAN - 1;
  const { isMarketError } = await import("@/core/market/port");
  let priceDeps;
  try {
    priceDeps = priceDepsFromEnv(db, log, scanId);
  } catch (error) {
    // No key: retrying cannot help. The fallback marks the legs needs_review `budget` and the scan completes.
    if (isMarketError(error, "invalid_request")) throw new FatalError("coingecko_not_configured");
    throw error;
  }
  const result = await runPriceChunk(priceDeps, scanId, lastChunk);
  const waitMs = result.retryAt ? Math.max(1_000, result.retryAt.getTime() - Date.now()) : null;
  if (waitMs !== null) {
    const parked = await advanceScan(db, { id: scanId, from: "pricing", fromStepCount: scan.counters.stepCount, to: "waiting_for_data", countStep: false });
    if (!parked) throw new Error("concurrent_update");
    await alertLongWait(scanId, parked.waitingSince, log);
  } else {
    await endWaitingSpell(db, scanId);
  }
  const after = await getScan(db, scanId);
  log.info(
    { ...result, waitMs, lastChunk, ms: Date.now() - started, cgCalls: after?.counters.cgCalls, legsPriced: after?.counters.legsPriced, stepCount: after?.counters.stepCount },
    result.done ? "price finished" : waitMs !== null ? "price parked: waiting_for_data" : "price chunk finished",
  );
  return { done: result.done, waitMs };
}

/** Not counted as a step: it stands in for the price step that failed. */
export async function priceFallbackStep(scanId: string): Promise<void> {
  "use step";
  const { advanceScan, getDb, getScan, scanLogger } = await stepDeps();
  const { failPricingRemainder } = await import("./price-step-deps");
  const db = getDb();
  const scan = await getScan(db, scanId);
  if (!scan) throw new FatalError("scan_not_found");
  if (scan.status === "waiting_for_data") {
    const moved = await advanceScan(db, { id: scanId, from: scan.status, fromStepCount: scan.counters.stepCount, to: "pricing", countStep: false });
    if (!moved) throw new Error("concurrent_update");
  }
  const marked = await failPricingRemainder(db, scanId);
  scanLogger(scanId, "price").warn({ marked }, "price step failed after retries; legs without a price marked needs_review budget");
}

export async function recordStep(scanId: string): Promise<void> {
  "use step";
  const scan = await enterStep(scanId, "record");
  // M3-01: the dead-market records. A CoinGecko failure marks record coverage and ends the scan `partial`.
  const { advanceScan, getDb, scanLogger } = await stepDeps();
  const { recordDepsFromEnv, runRecording } = await import("./record-step-deps");
  const db = getDb();
  const log = scanLogger(scanId, "record");
  const result = await runRecording(recordDepsFromEnv(db, log, scanId), scanId);
  const done = await advanceScan(db, {
    id: scanId,
    from: scan.status,
    fromStepCount: scan.counters.stepCount,
    to: result.status,
    countStep: false,
  });
  if (!done) throw new Error("concurrent_update");
  log.info({ ...result, cgCalls: done.counters.cgCalls, cgCacheHits: done.counters.cgCacheHits, stepCount: done.counters.stepCount }, `scan ${result.status}`);
  // M4-05: one credit reading per completed scan, throttled to 1 per 10 min; it never fails the scan.
  try {
    const { checkCreditUsageFromEnv } = await import("@/adapters/coingecko/key-usage-env");
    await checkCreditUsageFromEnv(db, log);
  } catch (error) {
    log.warn({ err: error }, "coingecko credit check failed");
  }
}

export async function failStep(scanId: string, code: ScanFailureCode): Promise<void> {
  "use step";
  const { failScan, getDb, getScan, scanLogger } = await stepDeps();
  const db = getDb();
  const before = await getScan(db, scanId);
  const failed = await failScan(db, scanId, code);
  const log = scanLogger(scanId, "fail");
  log.warn({ errorCode: code, updated: Boolean(failed), durationMs: failed?.durationMs }, "scan failed");
  // M4-08: one Sentry event per scan that ends failed (a retried step finds it already failed and sends none).
  if (!failed || !before) return;
  try {
    const { captureScanFailed } = await import("@/adapters/logging/scan-alerts");
    await captureScanFailed({ scanId, step: stepOfStatus(before.status), errorCode: code });
  } catch (error) {
    log.warn({ err: error }, "sentry scan_failed capture failed");
  }
}

/** M4-08: a scan parked in waiting_for_data for more than 10 minutes (across parks) captures a Sentry warning. */
async function alertLongWait(scanId: string, waitingSince: Date | null, log: Logger): Promise<void> {
  const now = new Date();
  if (!waitingTooLong(waitingSince, now) || !waitingSince) return;
  const waitingMs = now.getTime() - waitingSince.getTime();
  log.warn({ waitingMs }, "scan waiting_for_data for more than 10 minutes");
  try {
    const { captureScanWaiting } = await import("@/adapters/logging/scan-alerts");
    await captureScanWaiting(scanId, waitingMs);
  } catch (error) {
    log.warn({ err: error }, "sentry waiting capture failed");
  }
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
