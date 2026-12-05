import { start } from "workflow/api";
import type { JobRunner } from "@/core/scans/job-runner";
import { scanWorkflow } from "@/workflows/scan";

// The only JobRunner (ADR 0002): one Vercel Workflow run per scan. Locally (`next dev`, vitest with the
// @workflow/vitest plugin) the same call runs on the Local World.
export const workflowJobRunner: JobRunner = {
  async start(scanId) {
    const run = await start(scanWorkflow, [scanId]);
    return { runId: run.runId };
  },
};
