import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, CSP_HEADER, newNonce } from "@/core/security/csp";

// Next.js 16 Proxy (the renamed middleware): a per-request CSP nonce on the dynamic routes (M4-01). Next.js
// reads the nonce from the request's CSP header while rendering and stamps it on every script it emits.
// Static routes get the static policy from next.config.ts; the other security headers come from there too.
export function proxy(request: NextRequest): NextResponse {
  const nonce = newNonce((bytes) => crypto.getRandomValues(bytes));
  const csp = buildCsp({ nonce, dev: process.env.NODE_ENV === "development", sentryDsn: process.env.SENTRY_DSN });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set(CSP_HEADER, csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(CSP_HEADER, csp);
  return response;
}

// Must stay in step with DYNAMIC_ROUTE_PREFIX (a matcher has to be a literal). `/scan` alone is no route: it
// falls to the static 404 and keeps the static policy.
export const config = { matcher: ["/scan/:path+"] };
