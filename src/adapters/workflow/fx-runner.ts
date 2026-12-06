import { start } from "workflow/api";
import type { FxJobRunner } from "@/core/scans/job-runner";
import { isSupportedFiat } from "@/core/pricing/currencies";
import { fxWorkflow } from "@/workflows/fx";

// Background FX load (M2-03): one Workflow run per lazy fiat load, started by a read that found gaps.
export const workflowFxRunner: FxJobRunner = {
  async start(fiat, from, to) {
    if (!isSupportedFiat(fiat)) throw new RangeError(`unsupported fiat: ${fiat}`);
    const run = await start(fxWorkflow, [fiat, from.toISOString(), to.toISOString()]);
    return { runId: run.runId };
  },
};
