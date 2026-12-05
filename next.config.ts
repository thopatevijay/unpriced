import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // `next dev` would otherwise write an AGENTS.md into the repo root on every start; the project's
  // agent instructions live in CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

// Vercel Workflow (ADR 0002): compiles "use workflow" / "use step" and emits the flow routes.
export default withWorkflow(nextConfig);
