import { deleteExpiredScans } from "@/adapters/db/retention";
import { logger } from "@/adapters/logging/logger";
import { getDb } from "@/db/client";
import { isAuthorized, unauthorized } from "../../internal/auth";

// GET /api/cron/retention (M4-04): the daily Vercel cron (vercel.json, 03:00 UTC). Deletes scans past `expires_at`
// (30 days) with their events, legs, price assignments, market requests, dead records and the receipts only they
// cite, in batches of one statement each; the shared caches stay. Guarded by `Authorization: Bearer $CRON_SECRET`
// (Vercel sends it on cron calls); anything else gets 401. Logs and returns counts only, never an id or a wallet.
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!isAuthorized(request.headers.get("authorization"))) return unauthorized();
  const counts = await deleteExpiredScans(getDb(), new Date());
  logger.child({ step: "retention" }).info(counts, "retention done");
  return Response.json(counts, { headers: { "cache-control": "no-store" } });
}
