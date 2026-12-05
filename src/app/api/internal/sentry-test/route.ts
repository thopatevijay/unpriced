import * as Sentry from "@sentry/nextjs";
import { logger } from "@/adapters/logging/logger";
import { isAuthorized, unauthorized } from "../auth";

// Proves Sentry receives events from a deployment: throws a tagged test error. Bearer-guarded so nobody
// else can spend the Sentry quota.
export const dynamic = "force-dynamic";

class SentryTestError extends Error {
  override name = "SentryTestError";
}

export async function GET(request: Request): Promise<Response> {
  if (!isAuthorized(request.headers.get("authorization"))) return unauthorized();
  const error = new SentryTestError("sentry-test: deliberate test error (M0-08)");
  // Captured explicitly so the tags are certain and the event is flushed before the function freezes;
  // Sentry marks the error as captured, so onRequestError does not send it twice.
  const eventId = Sentry.captureException(error, { tags: { check: "sentry-test", scanId: "sentry-test" } });
  await Sentry.flush(2_000);
  logger.error({ route: "sentry-test", eventId, scanId: "sentry-test" }, "sentry-test: test error captured");
  throw error;
}
