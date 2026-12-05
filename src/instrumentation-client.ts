// Sentry for the browser. The DSN is a public, send-only identifier (not a secret): next.config.ts
// copies SENTRY_DSN into NEXT_PUBLIC_SENTRY_DSN at build time. No DSN at build (Preview) → disabled.
// No Session Replay (privacy: no PII is collected).
import * as Sentry from "@sentry/nextjs";
import { initBotId } from "botid/client/core";
import { sentryOptions } from "@/adapters/logging/sentry";

// Vercel BotID (ADR 0009): attaches the challenge to the one route the server checks.
initBotId({ protect: [{ path: "/api/scans", method: "POST" }] });

Sentry.init(sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN || undefined, process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development"));

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
