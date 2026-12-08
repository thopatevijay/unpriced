import type { init } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { REDACTED } from "./redact";
import { scrubEvent, sentryOptions } from "./sentry";

// BL-01 7507923680: SDK 11 streams spans and skips beforeSendTransaction, so spans need their own scrubber,
// and the Node SDK tags every event with the hostname unless includeServerName is off.
const KEY = "CG-canaryKEY0000000000000000";

describe("sentryOptions", () => {
  const options = sentryOptions("https://public@o0.ingest.sentry.io/0", "production");

  it("type-checks as the SDK's server options", () => {
    const typed: Parameters<typeof init>[0] = options;
    expect(typed?.dsn).toBe(options.dsn);
  });

  it("scrubs a streamed span's attributes and name", () => {
    const span = {
      name: `GET /api/x?x_cg_pro_api_key=${KEY}`,
      span_id: "a",
      trace_id: "b",
      attributes: {
        "url.full": { type: "string", value: `https://api.example/x?api_key=${KEY}` },
        "http.request.body": { type: "string", value: "raw-response-body" },
      },
    };
    const out = options.beforeSendSpan(span);
    const text = JSON.stringify(out);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("raw-response-body");
    expect(out.attributes["url.full"].value).toContain(REDACTED);
    expect(out.attributes["http.request.body"]).toBe(REDACTED);
    expect(out.span_id).toBe("a");
  });

  it("does not report the server name", () => {
    expect(options.includeServerName).toBe(false);
  });

  it("still scrubs error events the same way", () => {
    expect(options.beforeSend).toBe(scrubEvent);
    const event = scrubEvent({ request: { url: `https://x/?api-key=${KEY}`, data: "raw", cookies: "c" } });
    expect(JSON.stringify(event)).not.toContain(KEY);
    expect(event.request).toEqual({ url: `https://x/?api-key=${REDACTED}` });
  });
});
