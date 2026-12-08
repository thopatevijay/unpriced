// Content Security Policy and the other security headers (M4-01, ADR 0009). Pure: next.config.ts (static
// routes) and src/proxy.ts (dynamic routes, per-request nonce) pass in the environment.
//
// Two policies:
//   - Dynamic routes (/scan/**) are rendered per request, so Next.js stamps a fresh nonce on every script it
//     emits: `script-src 'nonce-…' 'strict-dynamic'`, no inline script without the nonce runs.
//   - Static routes (the landing, prerendered at build) have no request to carry a nonce, so their inline
//     bootstrap scripts are allowed with 'unsafe-inline' (the Next.js guidance for static pages). Every other
//     directive is the same strict one.
//
// connect-src is 'self' (the app's own API, including /api/rpc, the only path to Solana RPC) plus the Sentry
// ingest origin when a DSN is configured. Wallet Standard wallets need no origin here: they are browser
// extensions whose provider talks to the extension over postMessage and whose own network traffic runs in the
// extension's context, outside the page's CSP. The page never calls a wallet's RPC or a third-party API.
// Styles allow 'unsafe-inline' (React style attributes and next/font); no nonce goes in style-src, because
// a nonce there would disable 'unsafe-inline' and block style attributes.

import { THEME_SCRIPT_HASH } from "./inline-scripts";

export const CSP_HEADER = "Content-Security-Policy";

export interface CspOptions {
  /** Per-request nonce (dynamic routes). Absent: the static policy. */
  nonce?: string;
  /** `next dev`: React needs eval for its dev tooling (never in production). */
  dev: boolean;
  /** The Sentry DSN, if the browser reports errors (its origin joins connect-src). */
  sentryDsn?: string;
}

/** The origin a Sentry DSN posts to, or null when unset or not an https URL. */
export function sentryOrigin(dsn: string | undefined): string | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function buildCsp(options: CspOptions): string {
  // A hash (or nonce) in a policy disables 'unsafe-inline', so the theme script's hash goes in the nonce policy only.
  const script = options.nonce ? ["'self'", `'nonce-${options.nonce}'`, `'${THEME_SCRIPT_HASH}'`, "'strict-dynamic'"] : ["'self'", "'unsafe-inline'"];
  if (options.dev) script.push("'unsafe-eval'");
  const sentry = sentryOrigin(options.sentryDsn);
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", script],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["font-src", ["'self'"]],
    // `next dev` only: its tooling opens a websocket to a random local port.
    ["connect-src", ["'self'", ...(sentry ? [sentry] : []), ...(options.dev ? ["ws://127.0.0.1:*", "ws://localhost:*"] : [])]],
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  return directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}

/** A fresh nonce: 16 random bytes, base64 (CSP nonce-source grammar). */
export function newNonce(random: (bytes: Uint8Array) => Uint8Array): string {
  return btoa(String.fromCharCode(...random(new Uint8Array(16))));
}

/**
 * Headers every response carries (static and dynamic routes alike). Permissions-Policy names only features
 * Chromium recognises: an unknown one (e.g. `browsing-topics`) logs a console warning on every page (BL-01 7507155162).
 */
export const SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

/** Routes rendered per request: they get the nonce policy from src/proxy.ts instead of the static one. */
export const DYNAMIC_ROUTE_PREFIX = "/scan";
