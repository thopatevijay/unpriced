import * as Sentry from "@sentry/nextjs";

// Next.js server instrumentation (runs once per server instance). Only the Node.js runtime is used:
// the app has no Edge routes or proxy yet; add an edge config here when one appears.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
  }
}

// Reports errors thrown from route handlers, server components and server actions.
export const onRequestError = Sentry.captureRequestError;
