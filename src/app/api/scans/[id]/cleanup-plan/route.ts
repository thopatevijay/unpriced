import { createCleanupPlanHandler } from "../../cleanup-plan-handler";

// POST /api/scans/:id/cleanup-plan → { plan, reasons, readAt } (M4-02, ADR 0008): the scanned wallet's empty token
// accounts that can be closed, the ones that cannot and why, and the batches. Read-only: never builds or signs.
// Errors are {code,message}: 400 invalid_request, 403 bot (BotID), 404 not_found, 429 rate_limited, 502 upstream_error, 503 not_configured.
export const dynamic = "force-dynamic";

let post: ReturnType<typeof createCleanupPlanHandler> | undefined;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  post ??= createCleanupPlanHandler();
  const { id } = await context.params;
  return post(id, request);
}
