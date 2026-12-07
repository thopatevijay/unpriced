// Playwright discovers only the browser specs. Without this file it also picks up the vitest `*.test.ts`
// files in src/ and scripts/ and crashes. Each spec still starts its own server and database (none is
// started here). `@prod` specs (tests/e2e/*.prod.spec.ts) run only against production:
// `pnpm exec playwright test --grep-invert @prod` is the normal suite.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  // One worker: every local spec starts `next dev` on the same port (3000 + PORT_OFFSET) and the
  // same .next/workflow-data, so two spec files at once collide (EADDRINUSE).
  workers: 1,
});
