// Sentry for the browser. The DSN is a public, send-only identifier (not a secret): next.config.ts
// copies SENTRY_DSN into NEXT_PUBLIC_SENTRY_DSN at build time. No DSN at build (Preview) → disabled.
// No Session Replay (privacy: no PII is collected).
import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/adapters/logging/sentry";

Sentry.init(sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN || undefined, process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development"));

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
