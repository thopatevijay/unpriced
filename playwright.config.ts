// The keyless e2e (M4-06, ADR 0011 path 3): `env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm test:e2e`.
// webServer starts the replay server (tests/e2e/replay-server.ts: recorded CoinGecko and Solana responses, 599 for
// anything unrecorded) and the real app (tests/e2e/start-app.ts: a freshly migrated `unpriced_e2e` database on the
// local docker Postgres, then `next dev` with its vendor base URLs on the replay server and no real key). The global
// teardown prints the replay summary and fails the run on any unrecorded request or real vendor host.
// `pnpm fixtures:record` (ADR 0016) runs the same suite with E2E_RECORD=1: the replay server forwards only unrecorded
// CoinGecko requests to the live API with the recorder's own key (read by the replay server only, never the app).
// The older specs that start their own `next dev` run with playwright.standalone.config.ts.
import { defineConfig } from "@playwright/test";
import { APP_PORT, BASE_URL, REPLAY_PORT, REPLAY_URL } from "./tests/e2e/ports";

const recording = process.env.E2E_RECORD === "1";

export default defineConfig({
  testDir: "tests/e2e",
  // One app and one Local World, shared: the hero flow runs first (it starts the scan from the start page), then the
  // a11y pass reuses that scan (POST /api/scans dedupes per wallet and day).
  projects: [
    { name: "hero", testMatch: "**/hero.spec.ts" },
    { name: "a11y", testMatch: "**/a11y.spec.ts", dependencies: ["hero"] },
  ],
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? [["line"]] : [["list"]],
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: { baseURL: BASE_URL },
  webServer: [
    {
      command: `pnpm exec tsx${recording ? " --env-file-if-exists=.env" : ""} tests/e2e/replay-server.ts`,
      url: `${REPLAY_URL}/__replay/summary`,
      env: { E2E_REPLAY_PORT: String(REPLAY_PORT), E2E_RECORD: recording ? "1" : "0" },
      reuseExistingServer: false,
      stdout: "pipe",
      timeout: 30_000,
    },
    {
      command: "pnpm exec tsx tests/e2e/start-app.ts",
      url: `${BASE_URL}/api/health`,
      env: { E2E_PORT: String(APP_PORT), E2E_REPLAY_PORT: String(REPLAY_PORT) },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
