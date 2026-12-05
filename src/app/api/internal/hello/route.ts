import { start } from "workflow/api";
import { helloWorkflow } from "@/workflows/hello";
import { isAuthorized, unauthorized } from "../auth";

// Internal trigger for the hello workflow. Not public: every run spends Workflow events, so it is
// guarded by `Authorization: Bearer $CRON_SECRET`. With no secret configured (Preview), it always 401s.
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!isAuthorized(request.headers.get("authorization"))) return unauthorized();
  const run = await start(helloWorkflow);
  return Response.json({ runId: run.runId }, { status: 202 });
}
