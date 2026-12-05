// Sentry for the Node.js runtime, loaded by src/instrumentation.ts. DSN from SENTRY_DSN; without it
// (Preview, CI) the SDK stays disabled. Options and scrubbing: src/adapters/logging/sentry.ts.
import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/adapters/logging/sentry";

Sentry.init(sentryOptions(process.env.SENTRY_DSN, process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development"));
