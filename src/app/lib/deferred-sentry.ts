// Loads the Sentry browser SDK after the page has loaded instead of in the bootstrap bundle (M1-05 AC7,
// LCP ≤ 1.5 s on mobile). Error capture is deferred, not dropped: errors and unhandled rejections raised
// before the SDK is up are buffered and sent once it initialises.
import { sentryOptions } from "@/adapters/logging/sentry";

/** The parts of `@sentry/nextjs` the browser uses. A type-only import: nothing is bundled from here. */
export type SentryBrowser = Pick<typeof import("@sentry/nextjs"), "init" | "captureException" | "captureRouterTransitionStart">;

/** The window surface this module touches; injectable so the unit test needs no DOM. */
export interface DeferHost {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  readyState(): DocumentReadyState;
  whenIdle(run: () => void): void;
}

/** Errors held before the SDK loads. Bounded so a crash loop cannot grow memory. */
export const MAX_BUFFERED_ERRORS = 20;

export interface DeferredSentry {
  routerTransitionStart(...args: Parameters<SentryBrowser["captureRouterTransitionStart"]>): void;
  /** Settles once the SDK is initialised (or failed to load). For tests. */
  ready: Promise<void>;
}

/**
 * Wait after `load` before fetching the SDK. `load` can fire before the hero's first frame is presented,
 * and a chunk that finishes downloading before that frame is charged to the LCP (measured: 2.47 s
 * instead of 2.02 s locally when the chunk landed 10 ms before the paint).
 */
export const LOAD_AFTER_PAGE_LOAD_MS = 2000;

function browserHost(): DeferHost {
  const idle = (run: () => void) =>
    "requestIdleCallback" in window ? window.requestIdleCallback(run, { timeout: 2000 }) : setTimeout(run, 1);
  return {
    addEventListener: (type, listener) => window.addEventListener(type, listener),
    removeEventListener: (type, listener) => window.removeEventListener(type, listener),
    readyState: () => document.readyState,
    whenIdle: (run) => setTimeout(() => idle(run), LOAD_AFTER_PAGE_LOAD_MS),
  };
}

function errorOf(event: Event): unknown {
  if ("reason" in event) return (event as PromiseRejectionEvent).reason;
  const e = event as ErrorEvent;
  return e.error ?? e.message;
}

function afterLoad(host: DeferHost): Promise<void> {
  return new Promise((resolve) => {
    const idle = () => host.whenIdle(resolve);
    if (host.readyState() === "complete") return idle();
    const onLoad = () => {
      host.removeEventListener("load", onLoad);
      idle();
    };
    host.addEventListener("load", onLoad);
  });
}

export function startDeferredSentry(load: () => Promise<SentryBrowser>, host: DeferHost = browserHost()): DeferredSentry {
  const buffered: unknown[] = [];
  const hold = (event: Event) => {
    if (buffered.length < MAX_BUFFERED_ERRORS) buffered.push(errorOf(event));
  };
  host.addEventListener("error", hold);
  host.addEventListener("unhandledrejection", hold);
  let sdk: SentryBrowser | null = null;

  const ready = afterLoad(host)
    .then(load)
    .then((sentry) => {
      // Sentry's own global handlers take over from here; stop buffering first so nothing is sent twice.
      host.removeEventListener("error", hold);
      host.removeEventListener("unhandledrejection", hold);
      sentry.init(sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN || undefined, process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development"));
      sdk = sentry;
      for (const error of buffered.splice(0)) sentry.captureException(error);
    })
    .catch(() => {
      // The SDK chunk failed to load (offline, blocked by an extension). The app works without it.
      host.removeEventListener("error", hold);
      host.removeEventListener("unhandledrejection", hold);
    });

  return {
    ready,
    routerTransitionStart: (...args) => sdk?.captureRouterTransitionStart(...args),
  };
}
