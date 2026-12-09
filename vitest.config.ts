import { fileURLToPath } from "node:url";
import { workflow } from "@workflow/vitest";
import { defineConfig } from "vitest/config";
import { CG_FIXTURES_ABSENT, skippedSuites } from "./tests/helpers/cg-fixtures";

// Unit tests sit next to the code in src/ and in tests/unit, fixture-replay and DB tests in tests/, spike-
// script tests in scripts/. Playwright e2e (tests/e2e, M4-06) runs separately.
// Workflow integration tests (`*.workflow.test.ts`, plus the scan API test) run in their own project with
// the @workflow/vitest plugin: it compiles "use workflow"/"use step" and runs them in-process on a Local
// World, so `start()` works with no server. Its build artifacts go under node_modules/.cache.
const WORKFLOW_TESTS = [
  "tests/integration/scan-api.test.ts",
  "tests/integration/read-step.test.ts",
  "tests/integration/price-step.test.ts",
];

// ADR 0016: without the CoinGecko recordings (the public snapshot) the suites that replay them are left out, and
// tests/public-snapshot-skips.test.ts reports each one as skipped. With them present nothing is left out.
const NO_RECORDINGS = skippedSuites();
const NOTICE = Symbol.for("unpriced.cg-fixtures-notice"); // the config is loaded more than once per run
if (NO_RECORDINGS.length > 0 && !(NOTICE in globalThis)) {
  Object.assign(globalThis, { [NOTICE]: true });
  console.warn(
    `[vitest] ${NO_RECORDINGS.length} suites (tests/helpers/cg-fixtures.ts) and the single tests that need a recording are ` +
      `skipped: ${CG_FIXTURES_ABSENT}. \`--reporter=verbose\` lists each one.`,
  );
}
// Glob-escape the literal paths (`[id]` would otherwise be a character class).
const notRunnable = NO_RECORDINGS.map((f) => f.replace(/[[\]()]/g, "\\$&"));

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["{src,tests,scripts}/**/*.test.{ts,tsx,mts}"],
          exclude: ["**/node_modules/**", "tests/e2e/**", "tests/chain/**", ...WORKFLOW_TESTS, ...notRunnable],
        },
      },
      {
        // LiteSVM tests (M4-02): the real SPL Token and Token-2022 programs, in-process. `pnpm test:chain`.
        extends: true,
        test: {
          name: "chain",
          environment: "node",
          include: ["tests/chain/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
      {
        extends: true,
        plugins: [workflow({ rootDir: "node_modules/.cache/workflow-vitest" })],
        test: {
          name: "workflow",
          environment: "node",
          include: WORKFLOW_TESTS,
          exclude: notRunnable,
          // Step logs go to stdout; the API test captures its own logger at info level.
          env: { LOG_LEVEL: "warn" },
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
