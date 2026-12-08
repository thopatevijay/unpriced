import type { Logger } from "pino";
import { isAuthorized, unauthorized } from "@/app/api/internal/auth";
import { warmDemoScan } from "@/app/api/scans/warm-demo";
import { logger as rootLogger } from "@/adapters/logging/logger";
import { getDb } from "@/db/client";

// Daily budget cron (M4-05, vercel.json): reads the CoinGecko credit usage (unthrottled; alerts at 50% / 80% once a
// month) and warms the demo wallet's scan. Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Each half runs
// even if the other fails; the body holds numbers and ids only, never a key.
export const dynamic = "force-dynamic";

async function settle<T>(part: string, log: Logger, work: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await work();
  } catch (error) {
    log.error({ err: error, part }, "budget cron: part failed");
    return { error: error instanceof Error ? error.name : "error" };
  }
}

export async function GET(request: Request): Promise<Response> {
  if (!isAuthorized(request.headers.get("authorization"))) return unauthorized();
  const log = rootLogger.child({ route: "cron/budget" });
  const db = getDb();
  const credit = await settle("credit", log, async () => {
    const { checkCreditUsageFromEnv } = await import("@/adapters/coingecko/key-usage-env");
    return checkCreditUsageFromEnv(db, log, { throttle: false });
  });
  const warm = await settle("warm", log, () =>
    warmDemoScan({
      db: () => db,
      jobRunner: async () => (await import("@/adapters/workflow/job-runner")).workflowJobRunner,
      logger: log,
      now: () => new Date(),
    }),
  );
  log.info({ credit, warm }, "budget cron finished");
  return Response.json({ credit, warm }, { headers: { "cache-control": "no-store" } });
}
