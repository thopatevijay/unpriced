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
  // M2-04: the pricing engine is deterministic (same inputs, byte-identical outputs) and exact (bigint
  // rationals, never a float on an amount or price). No clock, no randomness, no float conversion.
  {
    files: ["src/core/pricing/**/*.{ts,tsx,mts,cts,js,mjs}"],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "Date", property: "now", message: "src/core/pricing is deterministic: take the time from the event (M2-04)." },
        { object: "Math", property: "random", message: "src/core/pricing is deterministic: no randomness (M2-04)." },
        ...["round", "floor", "ceil", "trunc", "pow", "fround"].map((property) => ({
          object: "Math",
          property,
          message: "src/core/pricing uses exact bigint rationals (rational.ts), never float math (M2-04).",
        })),
        { object: "Number", property: "parseFloat", message: "No float conversion in src/core/pricing (M2-04)." },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "src/core/pricing reads no clock (M2-04)." },
        { selector: "CallExpression[callee.name='Date']", message: "src/core/pricing reads no clock (M2-04)." },
        { selector: "CallExpression[callee.name='Number']", message: "No float conversion in src/core/pricing (M2-04)." },
        { selector: "CallExpression[callee.property.name='toFixed']", message: "No float formatting in src/core/pricing; use toDecimal (M2-04)." },
        { selector: "Literal[raw=/^\\d*\\.\\d|^\\d+e/i]", message: "No float literal in src/core/pricing; prices and amounts are decimal strings and bigint (M2-04)." },
      ],
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: "src/core does no network I/O; call an adapter (ADR 0001)." },
        { name: "XMLHttpRequest", message: "src/core does no network I/O; call an adapter (ADR 0001)." },
        { name: "WebSocket", message: "src/core does no network I/O; call an adapter (ADR 0001)." },
        { name: "process", message: "src/core reads no environment; pass config in (ADR 0001)." },
        { name: "parseFloat", message: "No float conversion in src/core/pricing (M2-04)." },
        { name: "crypto", message: "src/core/pricing is deterministic: no randomness (M2-04)." },
        { name: "performance", message: "src/core/pricing reads no clock (M2-04)." },
        { name: "setTimeout", message: "src/core/pricing does no scheduling (M2-04)." },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts", ".claude/**",
    // Generated by withWorkflow at build/dev time (self-gitignored).
    "src/app/.well-known/workflow/**",
  ]),
]);
