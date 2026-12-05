// M1-05 AC7 follow-up: the browser Sentry SDK loads after the page has loaded, and errors raised before
// then are still reported (deferred, never dropped).
import { describe, expect, it, vi } from "vitest";
import { MAX_BUFFERED_ERRORS, startDeferredSentry, type DeferHost, type SentryBrowser } from "@/app/lib/deferred-sentry";

function fakeHost(initial: DocumentReadyState) {
  const target = new EventTarget();
  let state = initial;
  const listeners = new Map<string, number>();
  const host: DeferHost = {
    addEventListener: (type, l) => {
      listeners.set(type, (listeners.get(type) ?? 0) + 1);
      target.addEventListener(type, l);
    },
    removeEventListener: (type, l) => {
      listeners.set(type, (listeners.get(type) ?? 0) - 1);
      target.removeEventListener(type, l);
    },
    readyState: () => state,
    whenIdle: (run) => queueMicrotask(run),
  };
  const fire = (type: string, init: Record<string, unknown>) => target.dispatchEvent(Object.assign(new Event(type), init));
  const finishLoad = () => {
    state = "complete";
    target.dispatchEvent(new Event("load"));
  };
  return { host, fire, finishLoad, listeners };
}

function fakeSentry() {
  const sdk = {
    init: vi.fn<(options: unknown) => undefined>(),
    captureException: vi.fn<(error: unknown) => string>(() => "id"),
    captureRouterTransitionStart: vi.fn<(href: string, navigationType: string) => undefined>(),
  };
  return sdk as typeof sdk & SentryBrowser;
}

describe("startDeferredSentry", () => {
  it("does not load the SDK before the load event", async () => {
    const { host } = fakeHost("loading");
    const load = vi.fn(async () => fakeSentry());
    startDeferredSentry(load, host);
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
  });

  it("loads after load, initialises with the shared options, and reports errors raised before it was up", async () => {
    const { host, fire, finishLoad, listeners } = fakeHost("interactive");
    const sdk = fakeSentry();
    const deferred = startDeferredSentry(async () => sdk, host);
    const boom = new Error("before sentry");
    fire("error", { error: boom, message: "before sentry" });
    fire("unhandledrejection", { reason: "rejected early" });
    finishLoad();
    await deferred.ready;
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.init.mock.calls[0]?.[0]).toMatchObject({ sendDefaultPii: false });
    expect(sdk.captureException.mock.calls.map((c) => c[0])).toEqual([boom, "rejected early"]);
    // Its own handlers take over: the buffer listeners are gone, so nothing is reported twice.
    expect(listeners.get("error")).toBe(0);
    expect(listeners.get("unhandledrejection")).toBe(0);
  });

  it("loads straight away when the page has already loaded, and forwards router transitions once up", async () => {
    const { host } = fakeHost("complete");
    const sdk = fakeSentry();
    const deferred = startDeferredSentry(async () => sdk, host);
    deferred.routerTransitionStart("/early", "push");
    await deferred.ready;
    deferred.routerTransitionStart("/scan/abc", "push");
    expect(sdk.captureRouterTransitionStart.mock.calls).toEqual([["/scan/abc", "push"]]);
  });

  it("bounds the buffer", async () => {
    const { host, fire } = fakeHost("complete");
    const sdk = fakeSentry();
    let release: (s: SentryBrowser) => void = () => undefined;
    const gate = new Promise<SentryBrowser>((resolve) => (release = resolve));
    const deferred = startDeferredSentry(() => gate, host);
    for (let i = 0; i < MAX_BUFFERED_ERRORS + 5; i++) fire("error", { error: new Error(String(i)) });
    release(sdk);
    await deferred.ready;
    expect(sdk.captureException).toHaveBeenCalledTimes(MAX_BUFFERED_ERRORS);
  });

  it("stops buffering if the SDK chunk fails to load", async () => {
    const { host, listeners } = fakeHost("complete");
    const deferred = startDeferredSentry(() => Promise.reject(new Error("chunk blocked")), host);
    await deferred.ready;
    expect(listeners.get("error")).toBe(0);
  });
});
