// M3-09 end to end in a real browser against local `next dev`: the dead-token list and record show "Value at last
// trade ({fiat})" from M3-01's recording step replayed (tests/fixtures/coingecko/records) and the INR hours recorded for
// the 2026 last trades (tests/fixtures/coingecko/fx-dead-records); no key, no network. Switching USD → INR with M3-06's
// picker re-renders from the database: the scan's CoinGecko counter and the replay server's request count stay
// unchanged. THAD's 2024 last trade has no INR rate: the FX-gap text, never a number. Also writes the design-review
// evidence: .review/M3-09/<screen>-<width>-<theme>.png and axe.json.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { startScanReplayServer } from "../helpers/coingecko-scan-replay";
import { pickCurrency } from "../helpers/currency-picker";

const OFFSET = Number(process.env.PORT_OFFSET ?? 0);
const APP_PORT = Number(process.env.E2E_PORT ?? 3000 + OFFSET);
const BASE_URL = `http://localhost:${APP_PORT}`;
const BASE_DB = process.env.TEST_DATABASE_URL ?? `postgres://postgres:postgres@localhost:${5432 + OFFSET}/unpriced`;
const E2E_DB = "unpriced_e2e_m309";
const OUT = resolve(".review/M3-09");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const THAD = "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1";
const DINGER = "6dY1p8rDdpUxuPvVHXg2WcASSPRAuVmJs1W6hma4pump";
const GAP = /No INR rate is stored for the hour of the last trade, so no INR value is shown\./;
const GAP_SHORT = /No INR rate for that hour/;

let server: ChildProcess | undefined;
let cg: Awaited<ReturnType<typeof startScanReplayServer>> | undefined;
let scanId = "";
const serverLog: string[] = [];
const axeRuns: Array<{ screen: string; width: number; theme: string; violations: unknown[]; passes: number }> = [];

test.describe.configure({ mode: "serial" });
test.use({ baseURL: BASE_URL, locale: "en-IN", timezoneId: "Asia/Kolkata" });

function dbUrl(name: string): string {
  const url = new URL(BASE_DB);
  url.pathname = `/${name}`;
  return url.toString();
}

async function cgCalls(): Promise<number> {
  const pool = new Pool({ connectionString: dbUrl(E2E_DB), max: 1 });
  try {
    const { rows } = await pool.query<{ n: number }>("SELECT cg_calls::int AS n FROM scans WHERE id = $1", [scanId]);
    return rows[0]!.n;
  } finally {
    await pool.end();
  }
}

async function waitForHealth(deadlineMs: number): Promise<void> {
  for (const until = Date.now() + deadlineMs; Date.now() < until; ) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) throw new Error(`next dev exited:\n${serverLog.join("")}`);
    try {
      if ((await fetch(`${BASE_URL}/api/health`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`next dev did not answer /api/health:\n${serverLog.slice(-40).join("")}`);
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const admin = new Pool({ connectionString: BASE_DB, max: 1 });
  await admin.query(`DROP DATABASE IF EXISTS ${E2E_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${E2E_DB}`);
  await admin.end();
  const pool = new Pool({ connectionString: dbUrl(E2E_DB), max: 1 });
  await migrate(drizzle({ client: pool }), { migrationsFolder: "drizzle" });
  await pool.end();
  const env = { ...process.env, DATABASE_URL: dbUrl(E2E_DB) };
  const seeded = JSON.parse(execFileSync("pnpm", ["exec", "tsx", "tests/helpers/seed-dead-records.ts"], { encoding: "utf8", env }).trim().split("\n").pop()!) as { scanId: string; dead: number; misses: number };
  expect(seeded).toMatchObject({ dead: 4, misses: 0 });
  scanId = seeded.scanId;
  const fx = JSON.parse(execFileSync("pnpm", ["exec", "tsx", "tests/helpers/seed-dead-fx.ts"], { encoding: "utf8", env }).trim().split("\n").pop()!) as { rowsWritten: number };
  expect(fx.rowsWritten).toBeGreaterThan(1000);
  // Any CoinGecko request the pages made would land here (and be a miss): the proof that switching makes none.
  cg = await startScanReplayServer([]);
  server = spawn("pnpm", ["exec", "next", "dev", "--port", String(APP_PORT)], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "development",
      DATABASE_URL: dbUrl(E2E_DB),
      DATABASE_URL_UNPOOLED: dbUrl(E2E_DB),
      SOLANA_RPC_URL: "http://127.0.0.1:9/never",
      HELIUS_API_KEY: "",
      COINGECKO_API_KEY: "m309-sentinel-not-a-key",
      COINGECKO_BASE_URL: cg.url,
      SENTRY_DSN: "",
      SENTRY_AUTH_TOKEN: "",
      CRON_SECRET: "",
      BOTID_DEV_BYPASS: "HUMAN",
      LOG_LEVEL: "warn",
    },
  });
  server.stdout?.on("data", (c: Buffer) => serverLog.push(c.toString()));
  server.stderr?.on("data", (c: Buffer) => serverLog.push(c.toString()));
  await waitForHealth(120_000);
});

test.afterAll(async () => {
  writeFileSync(resolve(OUT, "axe.json"), JSON.stringify(axeRuns, null, 2));
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  await cg?.close();
});


test("list: Value at last trade (USD) → INR with the picker; no CoinGecko call; THAD's hour shows the FX-gap text", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.clear());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/scan/${scanId}/dead`);
  const table = page.getByTestId("dead-table");
  await expect(table.getByRole("columnheader", { name: "Value at last trade (USD)" })).toBeVisible({ timeout: 30_000 });
  await expect(table.getByTestId("dead-value").first()).toHaveAttribute("data-kind", "value");
  const before = { cgCalls: await cgCalls(), upstream: cg!.calls.length };

  await pickCurrency(page, "inr");
  await expect(page).toHaveURL(/[?&]fiat=inr/);
  await expect(table.getByRole("columnheader", { name: "Value at last trade (INR)" })).toBeVisible({ timeout: 30_000 });
  const values = table.getByTestId("dead-value");
  await expect(values).toHaveCount(4);
  // 2026 last trades: an INR amount from the stored hourly rate; THAD (2024): the gap text and no rupee amount.
  await expect(values.filter({ hasText: "₹" })).toHaveCount(3);
  const gap = values.filter({ hasText: GAP_SHORT });
  await expect(gap).toHaveCount(1);
  await expect(gap).toHaveAttribute("data-kind", "gap");
  await expect(gap).not.toContainText("₹");
  await expect(page.getByTestId("fx-label")).toHaveText("FX: hourly, CoinGecko");
  await expect(page.getByTestId("dead-attribution")).toContainText("Data by CoinGecko API");

  const after = { cgCalls: await cgCalls(), upstream: cg!.calls.length };
  expect(after.cgCalls, "the scan's CoinGecko call counter is unchanged").toBe(before.cgCalls);
  expect(after.upstream, "no request reached CoinGecko").toBe(before.upstream);
  expect(cg!.calls).toEqual([]);
  writeFileSync(resolve(OUT, "currency-switch.json"), JSON.stringify({ scanId, before, after, rowsWithInr: 3, gapRows: 1 }, null, 2));
});

test("record: price, its source label and the value in INR; THAD's record shows the gap; the choice is remembered", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/scan/${scanId}/dead/${DINGER}?fiat=inr`);
  const facts = page.getByTestId("dead-fact-last-trade");
  await expect(facts.getByTestId("dead-price")).toContainText("per token (USD)", { timeout: 30_000 });
  await expect(facts.getByTestId("dead-price-source")).toHaveText("Price of the last trade (CoinGecko trades)");
  await expect(facts.getByTestId("dead-value")).toContainText(/Value at last trade \(INR\): ₹/);
  await expect(facts.getByTestId("dead-value-basis")).toHaveText("Amount held × price of the last trade × the hourly USD to INR rate for that hour (FX: hourly, CoinGecko).");
  await expect(page.getByTestId("dead-source-hash").first()).toContainText(/[0-9a-f]{64}/);

  await page.goto(`/scan/${scanId}/dead/${THAD}?fiat=inr`);
  const thad = page.getByTestId("dead-fact-last-trade");
  await expect(thad.getByTestId("dead-price-source")).toHaveText("Day close on the last trade day (CoinGecko pool candle)", { timeout: 30_000 });
  await expect(thad.getByTestId("dead-value")).toHaveText(GAP);
  // Opened without ?fiat=, the page takes the last chosen currency (local storage, as on the fix list).
  await page.evaluate(() => localStorage.setItem("unpriced.fiat", "inr"));
  await page.goto(`/scan/${scanId}/dead`);
  await expect(page).toHaveURL(/[?&]fiat=inr/, { timeout: 30_000 });
  expect(cg!.calls).toEqual([]);
});

const SCREENS: { name: string; url: () => string; ready: (p: Page) => Promise<void> }[] = [
  { name: "dead-list-usd", url: () => `/scan/${scanId}/dead?fiat=usd`, ready: (p) => expect(p.getByTestId("dead-list")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-list-inr", url: () => `/scan/${scanId}/dead?fiat=inr`, ready: (p) => expect(p.getByTestId("dead-list")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-record-trade-inr", url: () => `/scan/${scanId}/dead/${DINGER}?fiat=inr`, ready: (p) => expect(p.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-record-dayclose-usd", url: () => `/scan/${scanId}/dead/${THAD}?fiat=usd`, ready: (p) => expect(p.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-record-dayclose-inr-gap", url: () => `/scan/${scanId}/dead/${THAD}?fiat=inr`, ready: (p) => expect(p.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 }) },
];

for (const screen of SCREENS) {
  test(`review shots + axe: ${screen.name} at 375/768/1440, light and dark`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("console", (m) => (m.type() === "error" || m.type() === "warning" ? errors.push(`${m.type()}: ${m.text()}`) : undefined));
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    await page.addInitScript(() => localStorage.clear());
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.setViewportSize({ width, height: 900 });
        await page.goto(screen.url());
        await screen.ready(page);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${screen.name} ${width} has no horizontal overflow`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: resolve(OUT, `${screen.name}-${width}-${theme}.png`), fullPage: true, caret: "initial" });
        const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        axeRuns.push({ screen: screen.name, width, theme, violations: result.violations, passes: result.passes.length });
        const blocking = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        expect(blocking.map((v) => `${screen.name} ${width} ${theme} ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
      }
    }
    writeFileSync(resolve(OUT, `${screen.name}-console.json`), JSON.stringify(errors, null, 2));
    // No hydration mismatch or other console error (screenshots keep the caret: Playwright's caret hiding writes an
    // inline style before hydration, which React reports as a mismatch).
    expect(errors).toEqual([]);
  });
}
