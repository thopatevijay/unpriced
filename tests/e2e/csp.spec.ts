// M4-01 AC5: the landing, scan and cleanup pages load under the real CSP with 0 violations, against a local
// PRODUCTION server (`next start`, the policy users get). Needs a prior `pnpm build`. CSP_E2E_DEV=1 runs the
// same checks on `next dev` (its policy adds 'unsafe-eval'), which every other e2e spec uses. Needs the local
// docker Postgres (`make db-up`). Keyless: a completed scan with dead-token records is seeded from recorded CoinGecko responses (tests/helpers/seed-dead-records.ts), no network.
// Each page: every `securitypolicyviolation` event and every CSP console message is collected; React must
// hydrate (blocked scripts would stop it); dynamic pages must carry a nonce on their scripts.
// The cleanup page (M4-03) renders under the dynamic policy; its wallet discovery (Wallet Standard) adds no script.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

const OFFSET = Number(process.env.PORT_OFFSET ?? 0);
const APP_PORT = Number(process.env.E2E_PORT ?? 3000 + OFFSET);
const BASE_URL = `http://localhost:${APP_PORT}`;
const BASE_DB = process.env.TEST_DATABASE_URL ?? `postgres://postgres:postgres@localhost:${5432 + OFFSET}/unpriced`;
const E2E_DB = "unpriced_e2e_csp";
const DEV = process.env.CSP_E2E_DEV === "1";
const OUT = resolve(".review/M4-01");

// BL-01 7519459332 (owner decision 2026-12-09): off Vercel, `next start` serves BotID's challenge script
// (`/<uuid>/<uuid>/a-4-a/c.js`, loaded on the cleanup page) as text/plain, so the browser refuses it under strict
// MIME checking. That refusal is not a CSP violation and does not happen on Vercel (production verified, BL-01
// 7506263906). Only that exact message for that exact path on this server is ignored, and only when not on Vercel:
// every `securitypolicyviolation` event, every CSP console message and every other MIME refusal still fails.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BOTID_LOCAL_MIME_REFUSAL = new RegExp(
  `^Refused to execute script from '${BASE_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/${UUID}/${UUID}/a-4-a/c\\.js(\\?[^']*)?' ` +
    `because its MIME type \\('text/plain'\\) is not executable, and strict MIME type checking is enabled\\.$`,
);
const ignoreBotIdMimeRefusal = (text: string): boolean => !process.env.VERCEL && BOTID_LOCAL_MIME_REFUSAL.test(text);

let server: ChildProcess | undefined;
const serverLog: string[] = [];
let scanId = "";
let deadMint = "";
const results: { path: string; status: number | null; csp: string | null; violations: string[] }[] = [];

test.describe.configure({ mode: "serial" });
test.use({ baseURL: BASE_URL });

function dbUrl(name: string): string {
  const url = new URL(BASE_DB);
  url.pathname = `/${name}`;
  return url.toString();
}

async function resetDatabase(): Promise<void> {
  const admin = new Pool({ connectionString: BASE_DB, max: 1 });
  await admin.query(`DROP DATABASE IF EXISTS ${E2E_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${E2E_DB}`);
  await admin.end();
  const pool = new Pool({ connectionString: dbUrl(E2E_DB), max: 1 });
  await migrate(drizzle({ client: pool }), { migrationsFolder: "drizzle" });
  await pool.end();
}

async function waitForHealth(deadlineMs: number): Promise<void> {
  for (const until = Date.now() + deadlineMs; Date.now() < until; ) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) throw new Error(`next start exited:\n${serverLog.join("")}`);
    try {
      if ((await fetch(`${BASE_URL}/api/health`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`next start did not answer /api/health:\n${serverLog.slice(-40).join("")}`);
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  if (!DEV && !existsSync(".next/BUILD_ID")) throw new Error("csp.spec needs a production build: run `pnpm build` first");
  mkdirSync(OUT, { recursive: true });
  await resetDatabase();
  const url = dbUrl(E2E_DB);
  const seeded = JSON.parse(
    execFileSync("pnpm", ["exec", "tsx", "tests/helpers/seed-dead-records.ts"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: url } }).trim().split("\n").at(-1)!,
  ) as { scanId: string; deadMint: string | null };
  scanId = seeded.scanId;
  deadMint = seeded.deadMint ?? "";
  server = spawn("pnpm", ["exec", "next", DEV ? "dev" : "start", "--port", String(APP_PORT)], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_ENV: DEV ? "development" : "production", DATABASE_URL: url, DATABASE_URL_UNPOOLED: url, HELIUS_API_KEY: "", SOLANA_RPC_URL: "", COINGECKO_API_KEY: "", SENTRY_AUTH_TOKEN: "", CRON_SECRET: "", LOG_LEVEL: "warn" },
  });
  server.stdout?.on("data", (c: Buffer) => serverLog.push(c.toString()));
  server.stderr?.on("data", (c: Buffer) => serverLog.push(c.toString()));
  await waitForHealth(120_000);
});

test.afterAll(async () => {
  writeFileSync(resolve(OUT, "csp-violations.json"), JSON.stringify(results, null, 2));
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
});

/** Loads `path`, waits for hydration and the deferred Sentry load window, and returns every CSP violation. */
async function visit(page: Page, path: string, dynamic: boolean): Promise<void> {
  const violations: string[] = [];
  page.on("console", (m) => {
    const text = m.text();
    if (/content security policy|refused to (load|execute|connect|apply)/i.test(text) && !ignoreBotIdMimeRefusal(text)) violations.push(`console: ${text}`);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => console.error(`Content Security Policy violation: ${e.violatedDirective} ${e.blockedURI} at ${e.sourceFile}:${e.lineNumber}:${e.columnNumber} ${e.sample}`));
  });
  const res = await page.goto(path, { waitUntil: "networkidle" });
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll("header a, main, h1")].some((n) => Object.keys(n).some((k) => k.startsWith("__reactFiber$")))), {
      message: `React hydrated ${path}`,
      timeout: 30_000,
    })
    .toBe(true);
  // Sentry's chunk loads 2 s after `load` (src/app/lib/deferred-sentry.ts): give it the window.
  await page.waitForTimeout(3_500);
  const csp = res?.headers()["content-security-policy"] ?? null;
  results.push({ path, status: res?.status() ?? null, csp, violations });
  expect(csp, `${path} carries a CSP`).toContain("connect-src 'self'");
  if (dynamic) {
    expect(csp).toMatch(/script-src [^;]*'nonce-[A-Za-z0-9+/=]+'[^;]*'strict-dynamic'/);
    expect(await page.locator("script[nonce]").count()).toBeGreaterThan(0);
  } else {
    expect(csp).not.toContain("nonce-");
  }
  expect(violations, `${path}: CSP violations`).toEqual([]);
}

test("landing (static CSP): 0 violations", async ({ page }) => {
  await visit(page, "/", false);
});

test("scan page (nonce CSP): 0 violations", async ({ page }) => {
  await visit(page, `/scan/${scanId}`, true);
});

test("scan sub-pages (dead tokens, record, export): 0 violations", async ({ page }) => {
  await visit(page, `/scan/${scanId}/dead`, true);
  if (deadMint) await visit(page, `/scan/${scanId}/dead/${deadMint}`, true);
  await visit(page, `/scan/${scanId}/export`, true);
  await visit(page, `/scan/${scanId}/export/koinly`, true);
});

test("cleanup page (M4-03, nonce CSP): 0 violations", async ({ page }) => {
  // The seeded scan's wallet is a placeholder: its plan would be a live Solana read. This spec checks the policy, not
  // the plan, so the plan request is answered at once with the endpoint's own not-configured error (keyless).
  await page.route("**/cleanup-plan", (route) => route.fulfill({ status: 503, json: { code: "not_configured", message: "The Solana connection is not available right now." } }));
  await visit(page, `/scan/${scanId}/cleanup`, true);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Get back SOL from empty accounts");
});
