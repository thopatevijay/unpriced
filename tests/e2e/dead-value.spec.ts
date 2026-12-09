// M3-09 end to end in a real browser against local `next dev`: the dead-token list and record show "Value at last
// trade ({fiat})" from M3-01's recording step replayed (tests/fixtures/coingecko/records) and the INR hours recorded for
// the 2026 last trades (tests/fixtures/coingecko/fx-dead-records); no key, no network. Switching USD → INR with M3-06's
// picker re-renders from the database: the scan's CoinGecko counter stays unchanged. THAD's 2024 last trade has no INR
// rate yet: the FX-gap text, never a number, while the page starts the background `fxWorkflow` for that hour (BL-01
// 7482701452); the replay server answers it from tests/fixtures/coingecko/fx-dead-thad (held until the gap state is
// captured), and the page then shows the value. BL-01 7524241395: the record's daily-volume chart follows the chosen
// currency; its day-start hours load in the background too (tests/fixtures/coingecko/fx-dead-series), the chart stays
// in USD with a note until they are in. BL-01 7522801164: in-app links carry the currency shown. Also writes the
// design-review evidence:
// .review/M3-09/<screen>-<width>-<theme>.png and axe.json.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
/** tests/helpers/dead-fx.ts DEAD_FX_THAD_DIR (not imported: it pulls in the app's adapters). */
const DEAD_FX_THAD_DIR = "fx-dead-thad";
/** tests/helpers/dead-fx.ts DEAD_FX_SERIES_DIR: the INR day-start hours of THAD's and DINGER's daily series. */
const DEAD_FX_SERIES_DIR = "fx-dead-series";
let release: () => void = () => undefined;
const held = new Promise<void>((r) => (release = r));
const THAD_FX_CALLS = [
  "/coins/solana/market_chart/range?from=1713762000&interval=hourly&to=1713765600&vs_currency=inr",
  "/coins/solana/market_chart/range?from=1713762000&interval=hourly&to=1713765600&vs_currency=usd",
];
/** The replay keys of a recording folder whose window starts where `keep` says (THAD's series is 2024, DINGER's later). */
function recordedCalls(dir: string, keep: (fromMs: number) => boolean): string[] {
  const manifest = JSON.parse(readFileSync(resolve("tests/fixtures/coingecko", dir, "manifest.json"), "utf8")) as { path: string; params: Record<string, string> }[];
  return manifest
    .filter((e) => keep(Number(e.params.from) * 1000))
    .map((e) => `${e.path}?${Object.entries(e.params).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&")}`);
}
const IN_2024 = (ms: number) => new Date(ms).getUTCFullYear() === 2024;
const THAD_SERIES_CALLS = recordedCalls(DEAD_FX_SERIES_DIR, IN_2024);
const DINGER_SERIES_CALLS = recordedCalls(DEAD_FX_SERIES_DIR, (ms) => !IN_2024(ms));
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
  // Only THAD's 2024 INR hour and THAD's and DINGER's series day starts are recorded: any other request is a miss. Answers wait for `release()`
  // (at most 15 s, under the client's 20 s timeout) so the gap state can be captured first.
  rmSync(".next/workflow-data", { recursive: true, force: true });
  cg = await startScanReplayServer([DEAD_FX_THAD_DIR, DEAD_FX_SERIES_DIR], { hold: () => Promise.race([held, new Promise<void>((r) => setTimeout(r, 15_000))]) });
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


/** A full-page review shot and an axe run of the current page (serious or critical violations fail). */
async function shoot(page: Page, name: string, width: number, theme: string): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${name} ${width} has no horizontal overflow`).toBeLessThanOrEqual(0);
  await page.screenshot({ path: resolve(OUT, `${name}-${width}-${theme}.png`), fullPage: true, caret: "initial" });
  const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  axeRuns.push({ screen: name, width, theme, violations: result.violations, passes: result.passes.length });
  const blocking = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${name} ${width} ${theme} ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
}

test("list: USD → INR with the picker; THAD's missing hour shows the FX-gap text, is loaded in the background, then shows its value", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.clear());
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/scan/${scanId}/dead`);
  const table = page.getByTestId("dead-table");
  await expect(table.getByRole("columnheader", { name: "Value at last trade (USD)" })).toBeVisible({ timeout: 30_000 });
  await expect(table.getByTestId("dead-value").first()).toHaveAttribute("data-kind", "value");
  const before = { cgCalls: await cgCalls(), upstream: cg!.calls.length };
  expect(before.upstream, "USD needs no rate: no FX load").toBe(0);
  // A direct load of the list (no record page visited): each last-trade time shows once, its print half hidden (BL-01, M4-09).
  const times = table.locator("time");
  expect(await times.count()).toBeGreaterThan(0);
  for (const time of await times.all()) {
    await expect(time.locator(".time-print")).toBeHidden();
    await expect(time.locator(".time-screen")).toBeVisible();
  }

  await pickCurrency(page, "inr");
  await expect(page).toHaveURL(/[?&]fiat=inr/);
  await expect(table.getByRole("columnheader", { name: "Value at last trade (INR)" })).toBeVisible({ timeout: 30_000 });
  const values = table.getByTestId("dead-value");
  await expect(values).toHaveCount(4);
  // 2026 last trades: an INR amount from the stored hourly rate; THAD (2024): the gap text and no rupee amount, while
  // its hour loads in the background (the replay server holds the answer).
  await expect(values.filter({ hasText: "₹" })).toHaveCount(3);
  const gap = values.filter({ hasText: GAP_SHORT });
  await expect(gap).toHaveCount(1);
  await expect(gap).toHaveAttribute("data-kind", "gap");
  await expect(gap).not.toContainText("₹");
  await expect(page.getByTestId("currency-status")).toHaveText("Updating values to INR…");
  await expect(page.getByTestId("fx-label")).toHaveText("FX: hourly, CoinGecko");
  await expect(page.getByTestId("dead-attribution")).toContainText("Data by CoinGecko API");
  // One start for THAD's window: the usd and inr hourly charts, requested by the workflow step, not the page.
  await expect.poll(() => cg!.calls.length, { timeout: 30_000 }).toBe(2);
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId("dead-list")).toBeVisible();
    await expect(values.filter({ hasText: GAP_SHORT })).toHaveCount(1);
    await expect(page.getByTestId("currency-status")).toHaveText("Updating values to INR…");
    await shoot(page, "dead-list-inr-gap-loading", width, "light");
  }
  await page.goto(`/scan/${scanId}/dead/${THAD}?fiat=inr`);
  await expect(page.getByTestId("dead-fact-last-trade").getByTestId("dead-value")).toHaveText(GAP, { timeout: 30_000 });
  await expect(page.getByTestId("currency-status")).toHaveText("Updating values to INR…");
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // The loaded record in its gap state (not the route's loading skeleton): the gap sentence and the status.
    await expect(page.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("dead-fact-last-trade").getByTestId("dead-value")).toHaveText(GAP);
    // BL-01 7488037551: the gap fact itself says the rate is loading, not only the status by the currency picker.
    await expect(page.getByTestId("dead-value-loading")).toHaveText("Loading the INR rate for that hour now. The value appears here when it is in.");
    await expect(page.getByTestId("currency-status")).toHaveText("Updating values to INR…");
    await shoot(page, "dead-record-dayclose-inr-gap-loading", width, "light");
  }
  // The record page shares the list's last-trade window (no second start) and starts its chart's series window.
  await expect.poll(() => [...cg!.calls].sort(), { timeout: 30_000 }).toEqual([...THAD_FX_CALLS, ...THAD_SERIES_CALLS].sort());
  // Until the day-start rates are in, the chart stays in US dollars and says why.
  await expect(page.getByTestId("dead-chart")).toHaveAttribute("data-fiat", "usd");
  await expect(page.getByTestId("dead-chart-fx")).toHaveText("Some days in this series have no INR rate stored yet, so the chart and table stay in US dollars until they load.");

  // The recorded hour arrives: the open page re-reads itself (no navigation) and shows THAD's value; the status clears.
  const url = page.url();
  release();
  await expect(page.getByTestId("dead-fact-last-trade").getByTestId("dead-value")).toContainText(/Value at last trade \(INR\): ₹/, { timeout: 60_000 });
  await expect(page.getByTestId("currency-status")).toHaveText("", { timeout: 30_000 });
  expect(page.url(), "same page, re-read in place").toBe(url);
  await expect(page.getByTestId("dead-value-loading")).toHaveCount(0);
  // BL-01 7524241395: the chart, its axis labels and its table are now in rupees, each day at its start's hourly rate.
  const chart = page.getByTestId("dead-chart");
  await expect(chart).toHaveAttribute("data-fiat", "inr");
  await expect(chart.locator("text").first()).toHaveText(/^₹/);
  await expect(page.getByTestId("dead-chart-fx")).toHaveText("Each day's volume × the hourly USD to INR rate at 00:00 UTC that day (FX: hourly, CoinGecko).");
  await expect(page.getByTestId("dead-series-table").locator("th").nth(1)).toHaveText("Traded volume (INR)");
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await shoot(page, "dead-record-chart-inr", width, "light");
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/scan/${scanId}/dead?fiat=inr`);
  await expect(values.filter({ hasText: "₹" })).toHaveCount(4, { timeout: 60_000 });
  await expect(values.filter({ hasText: GAP_SHORT })).toHaveCount(0);
  await expect(page.getByTestId("currency-status")).toHaveText("", { timeout: 30_000 });

  const after = { cgCalls: await cgCalls(), upstream: cg!.calls.length };
  expect(after.cgCalls, "FX calls count on no scan's cap").toBe(before.cgCalls);
  expect([...cg!.calls].sort()).toEqual([...THAD_FX_CALLS, ...THAD_SERIES_CALLS].sort());
  expect(cg!.misses).toEqual([]);
  writeFileSync(resolve(OUT, "currency-switch.json"), JSON.stringify({ scanId, before, after, fxCalls: cg!.calls, rowsWithInr: 4, gapRows: 0 }, null, 2));
});

test("record: price, its source label and the value in INR; THAD's value after the load; the choice is remembered", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/scan/${scanId}/dead/${DINGER}?fiat=inr`);
  const facts = page.getByTestId("dead-fact-last-trade");
  await expect(facts.getByTestId("dead-price")).toContainText("per token (USD)", { timeout: 30_000 });
  await expect(facts.getByTestId("dead-price-source")).toHaveText("Price of the last trade (CoinGecko trades)");
  await expect(facts.getByTestId("dead-value")).toContainText(/Value at last trade \(INR\): ₹/);
  await expect(facts.getByTestId("dead-value-basis")).toHaveText("Amount held × price of the last trade × the hourly USD to INR rate for that hour (FX: hourly, CoinGecko).");
  await expect(page.getByTestId("dead-source-hash").first()).toContainText(/[0-9a-f]{64}/);
  // DINGER's chart: its series windows load in the background, then the chart is in rupees.
  await expect(page.getByTestId("dead-chart")).toHaveAttribute("data-fiat", "inr", { timeout: 60_000 });

  await page.goto(`/scan/${scanId}/dead/${THAD}?fiat=inr`);
  const thad = page.getByTestId("dead-fact-last-trade");
  await expect(thad.getByTestId("dead-price-source")).toHaveText("Day close on the last trade day (CoinGecko pool candle)", { timeout: 30_000 });
  await expect(thad.getByTestId("dead-value")).toContainText(/Value at last trade \(INR\): ₹/);
  await expect(thad.getByTestId("dead-value-basis")).toHaveText("Amount held × day close on the last trade day × the hourly USD to INR rate for that hour (FX: hourly, CoinGecko).");
  await expect(page.getByTestId("currency-status")).toHaveText("");
  // Opened without ?fiat=, the page takes the last chosen currency (local storage, as on the fix list).
  await page.evaluate(() => localStorage.setItem("unpriced.fiat", "inr"));
  await page.goto(`/scan/${scanId}/dead`);
  await expect(page).toHaveURL(/[?&]fiat=inr/, { timeout: 30_000 });
  expect([...cg!.calls].sort(), "every rate is in: no further load").toEqual([...THAD_FX_CALLS, ...THAD_SERIES_CALLS, ...DINGER_SERIES_CALLS].sort());
  expect(cg!.misses).toEqual([]);
});

test("BL-01 7522801164: a `?fiat=` page links on in the currency it shows, not the saved one", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("unpriced.fiat", "brl"));
  await page.goto(`/scan/${scanId}/dead?fiat=usd`);
  const table = page.getByTestId("dead-table");
  await expect(table.getByRole("columnheader", { name: "Value at last trade (USD)" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: "Back to the fix list" })).toHaveAttribute("href", `/scan/${scanId}?fiat=usd`);
  const open = table.getByRole("link", { name: /^Open record for / }).first();
  await expect(open).toHaveAttribute("href", /\?fiat=usd$/);
  await open.click();
  await expect(page.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/dead\/[1-9A-HJ-NP-Za-km-z]+\?fiat=usd$/);
  await expect(page.getByTestId("dead-fact-last-trade").getByTestId("dead-value")).toContainText("(USD)");
  await expect(page.getByTestId("dead-chart")).toHaveAttribute("data-fiat", "usd");
  await expect(page.getByRole("link", { name: "All tokens that stopped trading" })).toHaveAttribute("href", `/scan/${scanId}/dead?fiat=usd`);
});

const SCREENS: { name: string; url: () => string; ready: (p: Page) => Promise<void> }[] = [
  { name: "dead-list-usd", url: () => `/scan/${scanId}/dead?fiat=usd`, ready: (p) => expect(p.getByTestId("dead-list")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-list-inr", url: () => `/scan/${scanId}/dead?fiat=inr`, ready: (p) => expect(p.getByTestId("dead-list")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-record-trade-inr", url: () => `/scan/${scanId}/dead/${DINGER}?fiat=inr`, ready: (p) => expect(p.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-record-dayclose-usd", url: () => `/scan/${scanId}/dead/${THAD}?fiat=usd`, ready: (p) => expect(p.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-record-dayclose-inr-resolved", url: () => `/scan/${scanId}/dead/${THAD}?fiat=inr`, ready: (p) => expect(p.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 }) },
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
        await shoot(page, screen.name, width, theme);
      }
    }
    writeFileSync(resolve(OUT, `${screen.name}-console.json`), JSON.stringify(errors, null, 2));
    // No hydration mismatch or other console error (screenshots keep the caret: Playwright's caret hiding writes an
    // inline style before hydration, which React reports as a mismatch).
    expect(errors).toEqual([]);
  });
}

// BL-01 polish: a series with one day of data. No recorded record has one, so GAZA's recorded series is cut to its
// last real day in this e2e database only (its 30 Nov 2026 day start has a seeded INR rate: no load). Runs last.
test("review shots + axe: one-day chart (bar, one date, its note) in USD and INR at 375 and 1440", async ({ page }) => {
  test.setTimeout(120_000);
  const GAZA = "EyN71efD7oUEFMGh48u8PGNAF5fTMgP4Mpb41iHWpump";
  const pool = new Pool({ connectionString: dbUrl(E2E_DB), max: 1 });
  try {
    await pool.query("UPDATE dead_records SET liquidity_series = jsonb_build_array(liquidity_series -> -1) WHERE scan_id = $1 AND mint = $2", [scanId, GAZA]);
  } finally {
    await pool.end();
  }
  const calls = cg!.calls.length;
  await page.addInitScript(() => localStorage.clear());
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  for (const fiat of ["usd", "inr"] as const) {
    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/scan/${scanId}/dead/${GAZA}?fiat=${fiat}`);
      await expect(page.getByTestId("dead-chart-bar")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("dead-chart")).toHaveAttribute("data-fiat", fiat);
      await expect(page.getByTestId("dead-chart-one-day")).toHaveText("One day of trading data: the bar is that day's traded volume.");
      await shoot(page, `dead-record-one-day-${fiat}`, width, "light");
    }
  }
  expect(cg!.calls.length, "the day start's rate is stored: no load").toBe(calls);
});
