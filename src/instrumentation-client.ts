// Browser instrumentation. Runs before hydration on every page, so it stays small: the start page's
// LCP budget (1.5 s, Lighthouse mobile) counts every script byte fetched before the hero paints.
import { initBotId } from "botid/client/core";
import { config as zodConfig } from "zod/v4/core";
import { startDeferredSentry, type SentryBrowser } from "./app/lib/deferred-sentry";

// The CSP has no 'unsafe-eval' (M4-01). zod 4 probes `new Function("")` to decide whether to compile its
// object parsers; under the CSP that probe is a reported violation. Jitless mode skips the probe and the eval.
zodConfig({ jitless: true });

// Vercel BotID (ADR 0009): attaches the challenge to the one route the server checks. Kept eager: it is
// ~6 KB and only patches fetch; the challenge itself is fetched when a protected request is made.
initBotId({ protect: [{ path: "/api/scans", method: "POST" }] });

// Sentry for the browser (~110 KB gzip) loads after the page has loaded, in its own chunk. Errors
// thrown before then are buffered and reported once it is up. No DSN at build (Preview) → disabled.
const loadSentry = (): Promise<SentryBrowser> => import("./app/lib/sentry-browser");
const sentry = startDeferredSentry(loadSentry);

export function onRouterTransitionStart(...args: Parameters<SentryBrowser["captureRouterTransitionStart"]>): void {
  sentry.routerTransitionStart(...args);
}
