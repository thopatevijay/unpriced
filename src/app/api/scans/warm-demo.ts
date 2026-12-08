import type { Logger } from "pino";
import { failScan, findCachedScan, type AnyDb } from "@/adapters/db";
import { DEMO_WALLET, DEMO_WARM_AFTER_MS } from "@/core/scans/demo";
import { newScanId, scanDedupeKey } from "@/core/scans/ids";
import type { JobRunner } from "@/core/scans/job-runner";
import { insertOrExisting } from "./handlers";

// Demo warm-up (M4-05), run by the daily budget cron: when the demo wallet has no finished scan from the last 12 h, it
// starts a real scan of it (no daily cap, kept past retention), so the 24 h scan cache always holds a fresh one.

export interface WarmDemoDeps {
  db: () => AnyDb;
  jobRunner: () => Promise<JobRunner>;
  logger: Logger;
  now: () => Date;
}

export type WarmDemoResult =
  | { action: "fresh"; scanId: string }
  /** Today's scan of the demo wallet already exists (running, or finished earlier today). */
  | { action: "existing"; scanId: string }
  | { action: "started"; scanId: string; runId: string };

export async function warmDemoScan(deps: WarmDemoDeps): Promise<WarmDemoResult> {
  const db = deps.db();
  const now = deps.now();
  const fresh = await findCachedScan(db, DEMO_WALLET, new Date(now.getTime() - DEMO_WARM_AFTER_MS));
  if (fresh) return { action: "fresh", scanId: fresh.id };
  const { scan, created } = await insertOrExisting(db, newScanId(), DEMO_WALLET, await scanDedupeKey(DEMO_WALLET, "", now));
  if (!created) return { action: "existing", scanId: scan.id };
  try {
    const { runId } = await (await deps.jobRunner()).start(scan.id);
    deps.logger.info({ scanId: scan.id, runId }, "demo scan warm-up started");
    return { action: "started", scanId: scan.id, runId };
  } catch (error) {
    await failScan(db, scan.id, "start_failed");
    throw error;
  }
}
