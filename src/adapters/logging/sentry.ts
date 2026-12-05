import { scrubValue } from "./redact";

// Sentry options shared by the server (sentry.server.config.ts) and browser (instrumentation-client.ts)
// SDKs. Imports no SDK so both runtimes can use it. Without a DSN (Vercel Preview, CI, a fresh clone)
// the SDK is disabled and sends nothing.
//
// Privacy: sendDefaultPii is off, no Session Replay, and beforeSend runs the same redaction as the
// logger (redact.ts) over the whole event, then drops request bodies and cookies outright.

/** Traces: every transaction locally, 10% in production and preview (Developer plan quota). */
export function tracesSampleRate(environment: string): number {
  return environment === "development" ? 1.0 : 0.1;
}

interface ScrubbableEvent {
  request?: { data?: unknown; cookies?: unknown };
}

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  const scrubbed = scrubValue(event);
  if (scrubbed.request) {
    delete scrubbed.request.data;
    delete scrubbed.request.cookies;
  }
  return scrubbed;
}

export function sentryOptions(dsn: string | undefined, environment: string) {
  return {
    dsn,
    enabled: Boolean(dsn),
    environment,
    sendDefaultPii: false,
    tracesSampleRate: tracesSampleRate(environment),
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
    beforeBreadcrumb: <B>(breadcrumb: B): B => scrubValue(breadcrumb),
  };
}
