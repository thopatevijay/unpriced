// The specs that start their own server and database (M1-04 … M4-01), run one file at a time, e.g.
// `pnpm exec playwright test -c playwright.standalone.config.ts tests/e2e/fix-list.spec.ts`. The keyless e2e
// (`pnpm test:e2e`, M4-06) uses playwright.config.ts, whose webServer would collide with these (Next 16 refuses two
// `next dev` in one directory). `@prod` specs (tests/e2e/*.prod.spec.ts) run only against production:
// add `--grep-invert @prod` for the local suite.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  testIgnore: ["**/hero.spec.ts", "**/a11y.spec.ts"],
  // One worker: every local spec starts `next dev` on the same port (3000 + PORT_OFFSET) and the
  // same .next/workflow-data, so two spec files at once collide (EADDRINUSE).
  workers: 1,
});
