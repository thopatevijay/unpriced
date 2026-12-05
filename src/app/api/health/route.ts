import { logger } from "@/adapters/logging/logger";
import { pingDb } from "@/db/ping";

// Liveness + database reachability for uptime checks and M0-GATE. Public, so the body carries only
// status words and the commit sha: never a connection string, host or error message.
export const dynamic = "force-dynamic";

const DB_TIMEOUT_MS = 2_000;

/** Commit sha: Vercel's git metadata, or APP_GIT_SHA for CLI deploys built from a `git archive`. */
function version(): string {
  return process.env.VERCEL_GIT_COMMIT_SHA || process.env.APP_GIT_SHA || "unknown";
}

export async function GET(): Promise<Response> {
  const db = await pingDb(DB_TIMEOUT_MS);
  const healthy = db.status === "ok";
  if (!healthy) logger.warn({ route: "health", dbMs: db.ms, dbError: db.error }, "health: database down");
  return Response.json(
    { status: healthy ? "ok" : "degraded", version: version(), db: db.status },
    { status: healthy ? 200 : 503, headers: { "cache-control": "no-store", "server-timing": `db;dur=${db.ms}` } },
  );
}
