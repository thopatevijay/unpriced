import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import createNextIntlPlugin from "next-intl/plugin";
import { withWorkflow } from "workflow/next";
import { buildCsp, CSP_HEADER, DYNAMIC_ROUTE_PREFIX, SECURITY_HEADERS } from "./src/core/security/csp";

// next-intl (M3-06): the request config gives the locale and messages to server components and the provider.
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // No floating dev badge over the UI (it would sit in every design-review screenshot).
  devIndicators: false,
  // `next dev` would otherwise write an AGENTS.md into the repo root on every start; the project's
  // agent instructions live in CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Browser Sentry (src/instrumentation-client.ts). The DSN is public by design; nothing secret goes here.
  env: {
    NEXT_PUBLIC_SENTRY_DSN: process.env.SENTRY_DSN ?? "",
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: process.env.VERCEL_ENV ?? "development",
  },
  // Security headers (M4-01, src/core/security/csp.ts). Every route gets the common ones; every route except
  // the dynamic /scan/** gets the static CSP. /scan/** gets a per-request nonce policy from src/proxy.ts.
  async headers() {
    const staticCsp = buildCsp({ dev: process.env.NODE_ENV === "development", sentryDsn: process.env.SENTRY_DSN });
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      { source: `/:path((?!${DYNAMIC_ROUTE_PREFIX.slice(1)}/).*)`, headers: [{ key: CSP_HEADER, value: staticCsp }] },
    ];
  },
};

// Source maps are uploaded only when the build has all three Sentry settings (Vercel Production). Preview
// and local builds have no token, so the upload is switched off instead of failing the build. The token
// is read here, at build time, and never reaches a bundle.
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT);

// Vercel Workflow (ADR 0002) compiles "use workflow" / "use step" and emits the flow routes; Sentry wraps
// the result.
export default withSentryConfig(withWorkflow(withNextIntl(nextConfig)), {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !uploadSourceMaps },
  widenClientFileUpload: true,
  telemetry: false,
  silent: !process.env.CI,
});
