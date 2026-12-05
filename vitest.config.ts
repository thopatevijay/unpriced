import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests sit next to the code in src/, fixture-replay tests in tests/, spike-script tests in
// scripts/. Playwright e2e (tests/e2e, M4-06) runs separately.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["{src,tests,scripts}/**/*.test.{ts,tsx,mts}"],
    exclude: ["**/node_modules/**", "tests/e2e/**"],
  },
});
