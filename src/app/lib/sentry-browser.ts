// The Sentry browser entry, loaded on demand by src/instrumentation-client.ts (see deferred-sentry.ts).
// Named re-exports keep the lazy chunk to what the browser uses instead of the whole SDK namespace.
export { captureException, captureRouterTransitionStart, init } from "@sentry/nextjs";
