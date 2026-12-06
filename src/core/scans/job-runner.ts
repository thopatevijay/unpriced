// Orchestration port (ADR 0002). The Vercel Workflow adapter (src/adapters/workflow) is the only
// implementation, and stays the only one until a second runner is needed.
export interface JobRunner {
  /** Starts the durable scan job for an already-inserted `queued` scan. Returns the runner's run id. */
  start(scanId: string): Promise<{ runId: string }>;
}

/** Starts a background FX load (M2-03) for `fiat` over [from, to]; never runs inside the request. */
export interface FxJobRunner {
  start(fiat: string, from: Date, to: Date): Promise<{ runId: string }>;
}
