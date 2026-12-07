// Starting a background FX load from a read (M2-03; BL-01 7482701452): the one place a request asks for missing hourly
// rates. A Postgres token bucket (ADR 0009) lets at most one start through per key per 5 minutes across instances, so
// repeated reads of the same gap start one Workflow run; the CoinGecko calls run in that run's step (shared global
// budget and token bucket, cached in `fx_hourly`), never inside the request. Used by the events API (key per fiat)
// and the dead-token pages (key per fiat and window).
import type { Logger } from "pino";
import { takeTokens, type AnyDb, type BucketConfig } from "@/adapters/db";
import type { Fiat } from "@/core/pricing/currencies";
import { floorHour, type FxChunk } from "@/core/pricing/fx";
import type { FxJobRunner } from "@/core/scans/job-runner";

/** One background FX load per bucket key per 5 minutes, across all instances (Postgres bucket, ADR 0009). */
export const FX_LOAD_BUCKET: BucketConfig = { capacity: 1, refillPerSecond: 1 / 300 };

export interface FxLoadDeps {
  db: AnyDb;
  logger: Logger;
  /** Defaults to the Workflow runner, loaded on first use (reads that find no gap never pull in the runtime). */
  fxRunner?: () => Promise<FxJobRunner>;
}

const defaultFxRunner = async (): Promise<FxJobRunner> => (await import("@/adapters/workflow/fx-runner")).workflowFxRunner;

/**
 * Starts `fxWorkflow(fiat, from, to)` (hours floored) when the bucket `key` has a token. Returns whether a run started;
 * a failed start is logged, never thrown: the page still renders its honest FX-gap text.
 */
export async function startFxLoad(deps: FxLoadDeps, key: string, fiat: Fiat, w: FxChunk, context: Record<string, unknown> = {}): Promise<boolean> {
  if (fiat === "usd") return false;
  const slot = await takeTokens(deps.db, key, FX_LOAD_BUCKET);
  if (!slot.allowed) return false;
  try {
    const runner = await (deps.fxRunner ?? defaultFxRunner)();
    const { runId } = await runner.start(fiat, floorHour(w.from), floorHour(w.to));
    deps.logger.info({ ...context, fiat, from: w.from, to: w.to, runId }, "fx load started");
    return true;
  } catch (error) {
    deps.logger.error({ err: error, ...context, fiat }, "fx load did not start");
    return false;
  }
}

/** The bucket key of one window: starts are idempotent per (fiat, window) for 5 minutes. */
export const fxWindowKey = (fiat: Fiat, w: FxChunk): string => `fx:${fiat}:${floorHour(w.from).toISOString()}:${floorHour(w.to).toISOString()}`;

/** One start per window (each through its own bucket key); resolves when every start was tried. */
export async function startFxWindows(deps: FxLoadDeps, fiat: Fiat, windows: readonly FxChunk[], context: Record<string, unknown> = {}): Promise<number> {
  const started = await Promise.all(windows.map((w) => startFxLoad(deps, fxWindowKey(fiat, w), fiat, w, context)));
  return started.filter(Boolean).length;
}
