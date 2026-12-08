import { loadSloScans } from "@/adapters/db/slo";
import { deleteExpiredScans } from "@/adapters/db/retention";
import { captureSloBreach } from "@/adapters/logging/scan-alerts";
import { logger } from "@/adapters/logging/logger";
import { computeSlo, SLO_WINDOW_MS, type SloResult } from "@/core/scans/slo";
import { getDb } from "@/db/client";
import { isAuthorized, unauthorized } from "../../internal/auth";

// GET /api/cron/retention (M4-04): the daily Vercel cron (vercel.json, 03:00 UTC). Deletes scans past `expires_at`
// (30 days) with their events, legs, price assignments, market requests, dead records and the receipts only they
// cite, in batches of one statement each; the shared caches stay. Guarded by `Authorization: Bearer $CRON_SECRET`
// (Vercel sends it on cron calls); anything else gets 401. Logs and returns counts only, never an id or a wallet.
// M4-08: first computes the scan SLO over the last 24 h (src/core/scans/slo.ts) and sends a Sentry warning on a
// breach (≥ 5 eligible scans, < 95% within 3 minutes). A failed SLO check never blocks retention.
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!isAuthorized(request.headers.get("authorization"))) return unauthorized();
  const now = new Date();
  const slo = await checkSlo(now);
  const counts = await deleteExpiredScans(getDb(), now);
  logger.child({ step: "retention" }).info(counts, "retention done");
  return Response.json({ ...counts, slo }, { headers: { "cache-control": "no-store" } });
}

async function checkSlo(now: Date): Promise<SloResult | { error: string }> {
  const log = logger.child({ step: "slo" });
  try {
    const slo = computeSlo(await loadSloScans(getDb(), new Date(now.getTime() - SLO_WINDOW_MS)));
    log.info(slo, slo.breach ? "slo breach" : "slo checked");
    if (slo.breach) await captureSloBreach(slo, now.toISOString().slice(0, 10));
    return slo;
  } catch (error) {
    log.error({ err: error }, "slo check failed");
    return { error: "slo_check_failed" };
  }
}
