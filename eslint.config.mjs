import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// ADR 0001: src/core is the pure domain. It imports no framework, SDK or I/O, and nothing from the
// layers that sit around it. Vendors are reached only through src/adapters.
const coreBoundary = {
  paths: [
    { name: "fs", message: "src/core does no I/O (ADR 0001)." },
    { name: "net", message: "src/core does no I/O (ADR 0001)." },
    { name: "http", message: "src/core does no I/O (ADR 0001)." },
    { name: "https", message: "src/core does no I/O (ADR 0001)." },
    { name: "child_process", message: "src/core does no I/O (ADR 0001)." },
  ],
  patterns: [
    {
      group: [
        "next",
        "next/*",
        "react",
        "react/*",
        "react-dom",
        "react-dom/*",
        "@coingecko/*",
        "@solana/*",
        "@solana-program/*",
        "drizzle-orm",
        "drizzle-orm/*",
        "@neondatabase/*",
        "pino",
        "pino/*",
        "workflow",
        "workflow/*",
        "next-intl",
        "next-intl/*",
        "@tanstack/*",
        "node:*",
        "fs/*",
        "axios",
        "undici",
        "node-fetch",
        "ky",
        "got",
        "cross-fetch",
        "isomorphic-fetch",
      ],
      message: "src/core imports no framework, SDK or I/O (ADR 0001). Put vendor code behind src/adapters.",
    },
    {
      group: [
        "@/adapters",
        "@/adapters/*",
        "@/app",
        "@/app/*",
        "@/workflows",
        "@/workflows/*",
        "@/db",
        "@/db/*",
        "**/adapters",
        "**/adapters/**",
        "**/app",
        "**/app/**",
        "**/workflows",
        "**/workflows/**",
        "**/db",
        "**/db/**",
      ],
      message: "Dependencies point inward: src/core cannot import adapters, app, workflows or db (ADR 0001).",
    },
  ],
};

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/core/**/*.{ts,tsx,mts,cts,js,mjs}"],
    rules: {
      "no-restricted-imports": ["error", coreBoundary],
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: "src/core does no network I/O; call an adapter (ADR 0001)." },
        { name: "XMLHttpRequest", message: "src/core does no network I/O; call an adapter (ADR 0001)." },
        { name: "WebSocket", message: "src/core does no network I/O; call an adapter (ADR 0001)." },
        { name: "process", message: "src/core reads no environment; pass config in (ADR 0001)." },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts", ".claude/**"]),
]);
