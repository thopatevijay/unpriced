// Orchestration port (ADR 0002). The Vercel Workflow adapter (src/adapters/workflow) is the only
// implementation, and stays the only one until a second runner is needed.
export interface JobRunner {
  /** Starts the durable scan job for an already-inserted `queued` scan. Returns the runner's run id. */
  start(scanId: string): Promise<{ runId: string }>;
}
