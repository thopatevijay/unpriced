import { isSensitiveKey, REDACTED, scrubValue } from "./redact";

// Sentry options shared by the server (sentry.server.config.ts) and browser (instrumentation-client.ts)
// SDKs. Imports no SDK so both runtimes can use it. Without a DSN (Vercel Preview, CI, a fresh clone)
// the SDK is disabled and sends nothing.
//
// Privacy: sendDefaultPii is off, no Session Replay, and beforeSend runs the same redaction as the
// logger (redact.ts) over the whole event, then drops request bodies and cookies outright.
// Spans: SDK 11 streams spans by default (`traceLifecycle: 'stream'`) and then ignores
// beforeSendTransaction, so beforeSendSpan runs the same redaction on every span (BL-01 7507923680).
// includeServerName is off: the Node SDK would otherwise tag every event with the hostname.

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

interface ScrubbableSpan {
  attributes?: Record<string, unknown>;
}

/** Span attributes use dotted keys (`http.request.body`): one whose last segment is sensitive is dropped. */
export function scrubSpan<S extends ScrubbableSpan>(span: S): S {
  const scrubbed = scrubValue(span);
  const attributes = scrubbed.attributes;
  if (!attributes) return scrubbed;
  for (const key of Object.keys(attributes)) {
    if (isSensitiveKey(key.split(".").pop() ?? key)) attributes[key] = REDACTED;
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
    beforeSendSpan: scrubSpan,
    includeServerName: false,
    beforeBreadcrumb: <B>(breadcrumb: B): B => scrubValue(breadcrumb),
  };
}
