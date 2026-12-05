import { createHash, timingSafeEqual } from "node:crypto";
import { start } from "workflow/api";
import { helloWorkflow } from "@/workflows/hello";

// Internal trigger for the hello workflow. Not public: every run spends Workflow events, so it is
// guarded by `Authorization: Bearer $CRON_SECRET`. With no secret configured (Preview), it always 401s.
export const dynamic = "force-dynamic";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function isAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  // Compare fixed-length digests so neither the length nor the content leaks through timing.
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

export async function POST(request: Request): Promise<Response> {
  if (!isAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const run = await start(helloWorkflow);
  return Response.json({ runId: run.runId }, { status: 202 });
}
