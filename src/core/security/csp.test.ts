import { describe, expect, it } from "vitest";
import { buildCsp, newNonce, SECURITY_HEADERS, sentryOrigin } from "./csp";
import { THEME_SCRIPT, THEME_SCRIPT_HASH } from "./inline-scripts";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `));

describe("CSP (M4-01)", () => {
  it("dynamic policy: nonce + strict-dynamic, no unsafe-inline or unsafe-eval in production", () => {
    const csp = buildCsp({ nonce: "abc123==", dev: false });
    expect(directive(csp, "script-src")).toBe(`script-src 'self' 'nonce-abc123==' '${THEME_SCRIPT_HASH}' 'strict-dynamic'`);
    expect(csp).not.toContain("unsafe-eval");
  });

  it("the theme script's hash matches the script the layout renders", async () => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(THEME_SCRIPT)));
    expect(THEME_SCRIPT_HASH).toBe(`sha256-${Buffer.from(digest).toString("base64")}`);
  });

  it("static policy keeps every other directive strict", () => {
    const csp = buildCsp({ dev: false });
    expect(directive(csp, "script-src")).toBe("script-src 'self' 'unsafe-inline'");
    for (const d of ["connect-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "default-src 'self'"]) expect(csp).toContain(d);
  });

  it("connect-src adds only the Sentry ingest origin, never a path or key", () => {
    const csp = buildCsp({ dev: false, sentryDsn: "https://pubkey@o123.ingest.us.sentry.io/456" });
    expect(directive(csp, "connect-src")).toBe("connect-src 'self' https://o123.ingest.us.sentry.io");
    expect(sentryOrigin("not a url")).toBeNull();
    expect(sentryOrigin("http://x.example/1")).toBeNull();
  });

  it("dev adds unsafe-eval (React dev tooling)", () => {
    expect(directive(buildCsp({ dev: true, nonce: "n" }), "script-src")).toContain("'unsafe-eval'");
  });

  it("nonces are fresh base64", () => {
    const a = newNonce((b) => crypto.getRandomValues(b));
    const b = newNonce((b) => crypto.getRandomValues(b));
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(a).not.toBe(b);
  });

  it("Permissions-Policy denies the sensitive features and names no feature Chromium rejects (BL-01 7507155162)", () => {
    const policy = SECURITY_HEADERS.find((h) => h.key === "Permissions-Policy")?.value ?? "";
    expect(policy.split(", ")).toEqual(["camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()"]);
    expect(policy).not.toContain("browsing-topics");
  });
});
