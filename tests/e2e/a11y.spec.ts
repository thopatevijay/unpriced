// M3-06 a11y pass, end to end in a real browser against local `next dev` with real completed scans (same harness as
// fix-list.spec.ts and koinly-export.spec.ts, no keys and no network):
//   - a fresh `unpriced_e2e_a11y` database on the local docker Postgres (`make db-up`), migrated;
//   - recorded M0-03 Helius pages and M2-06 price-scan / M2-07 FX CoinGecko responses replayed;
//   - two real public wallets scanned through POST /api/scans and the Workflow (Local World).
// Covers: axe (WCAG 2.2 AA tags) with 0 serious/critical violations on every screen; keyboard paths (skip link, the
// currency combobox, the receipt drawer's focus trap); a visible focus ring on every tab stop; reduced motion; and
// AC1, USD → INR → BRL on a completed scan with no new scan and no CoinGecko call. Writes the design-review evidence:
// .review/M3-06/<screen>-<width>-<theme>.png, axe.json and currency-switch.json.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { startScanReplayServer } from "../helpers/coingecko-scan-replay";
import { pickCurrency } from "../helpers/currency-picker";
import { startMultiWalletReplayServer, WALLET_SCRIPTS } from "../helpers/helius-replay";

const OFFSET = Number(process.env.PORT_OFFSET ?? 0);
const APP_PORT = Number(process.env.E2E_PORT ?? 3000 + OFFSET);
const BASE_URL = `http://localhost:${APP_PORT}`;
const BASE_DB = process.env.TEST_DATABASE_URL ?? `postgres://postgres:postgres@localhost:${5432 + OFFSET}/unpriced`;
const E2E_DB = "unpriced_e2e_a11y";
const OUT = resolve(".review/M3-06");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SENTINEL = `m306-sentinel-${randomBytes(12).toString("hex")}`;
const CG_DIRS = ["price-scan-2gvbc7up", "price-scan-3v1tqulu", "fx-scan-3v1tqulu", "price-scan-7ls3xt1t", "price-scan-3tamjqzh", "price-scan-3mt4sd5t"];
const PUMP = WALLET_SCRIPTS["pumpfun-trader"]!;
const PRE2022 = WALLET_SCRIPTS["pre-dec-2022"]!;
const STATUS_PATH = /\/api\/scans\/[0-9a-hjkmnp-tv-z]{32}$/;

let server: ChildProcess | undefined;
let helius: Awaited<ReturnType<typeof startMultiWalletReplayServer>> | undefined;
let cg: Awaited<ReturnType<typeof startScanReplayServer>> | undefined;
const serverLog: string[] = [];
const axeRuns: Array<{ screen: string; width: number; theme: string; violations: unknown[]; passes: number }> = [];
const scans: { pump?: string; pre2022?: string; dead?: string } = {};
let receiptLeg: number | undefined;
let deadMint: string | undefined;

test.describe.configure({ mode: "serial" });
// en-IN in Asia/Kolkata: the zone reads "IST" and INR groups in lakhs, the locale the storyboard's INR switch shows.
test.use({ baseURL: BASE_URL, locale: "en-IN", timezoneId: "Asia/Kolkata" });

function dbUrl(name: string): string {
  const url = new URL(BASE_DB);
  url.pathname = `/${name}`;
  return url.toString();
}

async function resetDatabase(): Promise<void> {
  const admin = new Pool({ connectionString: BASE_DB, max: 1 });
  try {
    await admin.query("SELECT 1");
  } catch (err) {
    throw new Error(`a11y e2e needs the local docker Postgres (make db-up): ${String(err)}`);
  }
  await admin.query(`DROP DATABASE IF EXISTS ${E2E_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${E2E_DB}`);
  await admin.end();
  const pool = new Pool({ connectionString: dbUrl(E2E_DB), max: 1 });
  await migrate(drizzle({ client: pool }), { migrationsFolder: "drizzle" });
  await pool.end();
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
  await resetDatabase();
  helius = await startMultiWalletReplayServer(0);
  cg = await startScanReplayServer(CG_DIRS);
  rmSync(".next/workflow-data", { recursive: true, force: true });
  const url = dbUrl(E2E_DB);
  server = spawn("pnpm", ["exec", "next", "dev", "--port", String(APP_PORT)], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "development",
      DATABASE_URL: url,
      DATABASE_URL_UNPOOLED: url,
      SOLANA_RPC_URL: helius.url,
      HELIUS_API_KEY: "",
      COINGECKO_API_KEY: SENTINEL,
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
  await helius?.close();
  await cg?.close();
});

async function json<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  expect(res.ok(), path).toBe(true);
  return (await res.json()) as T;
}

async function waitForTerminal(page: Page, id: string, timeoutMs = 150_000): Promise<void> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; ) {
    const { status } = await json<{ status: string }>(page, `/api/scans/${id}`);
    // The recordings hold no recording-step (`/tokens/multi/`) responses, so a wallet with tokens ends `partial`.
    if (status === "complete" || status === "partial") return;
    if (status === "failed") throw new Error(`scan ${id} failed`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`scan ${id} did not finish:\n${serverLog.slice(-30).join("")}`);
}

/** Polls the events endpoint until this scan's rates for `fiat` are in fx_hourly (the background load is done). */
async function waitForRates(page: Page, id: string, fiat: string): Promise<void> {
  for (const until = Date.now() + 120_000; Date.now() < until; ) {
    const body = await json<{ fxStatus: string }>(page, `/api/scans/${id}/events?view=fix&fiat=${fiat}`);
    if (body.fxStatus === "ready") return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${fiat} rates did not load`);
}

test("real scans: two recorded public wallets, INR and BRL rates loaded", async ({ page }) => {
  test.setTimeout(400_000);
  for (const [key, w] of [["pump", PUMP], ["pre2022", PRE2022]] as const) {
    const res = await page.request.post("/api/scans", { data: { wallet: w.address } });
    expect(res.status()).toBe(202);
    scans[key] = ((await res.json()) as { id: string }).id;
    await waitForTerminal(page, scans[key]!);
  }
  // In production the hourly FX table is filled by earlier loads; here the first read of each currency starts the load
  // (from the recorded FX responses), and AC1 runs after it.
  await waitForRates(page, scans.pump!, "inr");
  await waitForRates(page, scans.pump!, "brl");
  type Ev = { tier: string; primaryLeg: number; legs: { n: number; id: number }[] };
  const fix = await json<{ events: Ev[] }>(page, `/api/scans/${scans.pump}/events?view=fix`);
  const e = fix.events.find((x) => x.tier === "own_fill") ?? fix.events[0];
  receiptLeg = e?.legs.find((l) => l.n === e.primaryLeg)?.id;
  expect(receiptLeg).toBeDefined();
});

test("dead-market records: M3-01's recording step replayed into this database (keyless)", () => {
  test.setTimeout(180_000);
  // A scan whose legs move M3-01's recorded mints; the real recording step answers from tests/fixtures/coingecko/records.
  const out = execFileSync("pnpm", ["exec", "tsx", "tests/helpers/seed-dead-records.ts"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: dbUrl(E2E_DB) } });
  const seeded = JSON.parse(out.trim().split("\n").pop()!) as { scanId: string; deadMint: string | null; mints: number; dead: number; misses: number };
  expect(seeded).toMatchObject({ mints: 5, dead: 4, misses: 0 });
  scans.dead = seeded.scanId;
  deadMint = seeded.deadMint ?? undefined;
  expect(deadMint).toBeDefined();
});

test("AC1: USD → INR → BRL on a completed scan: values change, no new scan, no CoinGecko call", async ({ page }) => {
  test.setTimeout(150_000);
  const id = scans.pump!;
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/scans") posts += 1;
  });
  const before = { cgCalls: (await json<{ counters: { cgCalls: number } }>(page, `/api/scans/${id}`)).counters.cgCalls, upstream: cg!.calls.length };
  await page.goto(`/scan/${id}`);
  const value = page.locator("[data-testid=fix-row]:visible").first().locator("td").nth(2);
  await expect(value).toHaveText(/^\$/);
  const usd = await value.textContent();
  await pickCurrency(page, "inr");
  await expect(page).toHaveURL(/[?&]fiat=inr/);
  await expect(value).toHaveText(/^₹/);
  await expect(page.getByTestId("fx-label").first()).toHaveText("FX: hourly, CoinGecko");
  const inr = await value.textContent();
  await pickCurrency(page, "brl");
  await expect(page).toHaveURL(/[?&]fiat=brl/);
  await expect(value).toHaveText(/^R\$/);
  const brl = await value.textContent();
  const after = { cgCalls: (await json<{ counters: { cgCalls: number } }>(page, `/api/scans/${id}`)).counters.cgCalls, upstream: cg!.calls.length };
  const evidence = { scan: id, firstRow: { usd, inr, brl }, postApiScans: posts, before, after };
  writeFileSync(resolve(OUT, "currency-switch.json"), JSON.stringify(evidence, null, 2));
  expect(new Set([usd, inr, brl]).size).toBe(3);
  expect(posts, "switching currency never posts a scan").toBe(0);
  expect(after.cgCalls, "the scan's CoinGecko call counter is unchanged").toBe(before.cgCalls);
  expect(after.upstream, "no request reached CoinGecko (the replay server)").toBe(before.upstream);
  // The choice is remembered: a link without ?fiat= opens in BRL.
  await page.goto(`/scan/${id}`);
  await expect(page).toHaveURL(/[?&]fiat=brl/);
  await expect(value).toHaveText(/^R\$/);
});

test("keyboard: the currency combobox (open, search, move, pick, Escape)", async ({ page }) => {
  await page.goto(`/scan/${scans.pump}`);
  const box = page.getByRole("combobox", { name: "Currency" });
  await expect(box).toHaveAttribute("aria-expanded", "false");
  await box.focus();
  await page.keyboard.press("ArrowDown");
  await expect(box).toHaveAttribute("aria-expanded", "true");
  const list = page.getByRole("listbox", { name: "Currencies with CoinGecko price history" });
  await expect(list.getByRole("option")).toHaveCount(46);
  await expect(list.getByRole("option", { selected: true })).toHaveText(/USD/);
  await page.keyboard.type("rupee");
  await expect(list.getByRole("option").first()).toHaveText(/INR.*Indian Rupee/);
  await expect(box).toHaveAttribute("aria-activedescendant", /inr$/);
  await page.keyboard.press("ArrowDown");
  await expect(box).toHaveAttribute("aria-activedescendant", /lkr$/);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/[?&]fiat=inr/);
  await expect(box).toHaveAttribute("aria-expanded", "false");
  await expect(box).toBeFocused();
  await page.keyboard.type("ghs");
  await expect(list.getByRole("option")).toHaveCount(0);
  await expect(page.getByText(/No currency matches “ghs”/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(box).toHaveAttribute("aria-expanded", "false");
  await expect(box).toHaveValue(/^INR/);
});

test("keyboard: skip link, then the receipt drawer traps focus, Escape closes and returns focus", async ({ page }) => {
  await page.goto(`/scan/${scans.pump}`);
  await expect(page.locator("[data-testid=fix-row]:visible").first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  const button = page.locator("[data-testid=fix-row]:visible").first().locator("[data-receipt-leg]");
  await button.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Receipt" });
  await expect(drawer).toBeVisible();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press(i % 2 ? "Shift+Tab" : "Tab");
    expect(await drawer.evaluate((d) => d.contains(document.activeElement)), `focus stays in the drawer (tab ${i})`).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(button).toBeFocused();
});

/** Tabs through the page; every focused element must show a visible focus indicator (outline ≥ 2 px). */
async function assertVisibleFocus(page: Page, url: string, ready: (p: Page) => Promise<void>, stops = 40): Promise<number> {
  await page.goto(url);
  await ready(page);
  let seen = 0;
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return { tag: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} ${el.textContent?.trim().slice(0, 30) ?? ""}`, style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    if (!f) break;
    seen += 1;
    expect(f.style !== "none" && f.width >= 2, `visible focus on ${f.tag} (${f.style} ${f.width}px)`).toBe(true);
  }
  return seen;
}

test("visible focus on every tab stop: start, fix list, export, Koinly flow, dead list and record", async ({ page }) => {
  test.setTimeout(120_000);
  const h1 = (p: Page) => expect(p.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await assertVisibleFocus(page, "/", h1)).toBeGreaterThan(3);
  expect(await assertVisibleFocus(page, `/scan/${scans.pump}`, (p) => expect(p.locator("[data-testid=fix-row]:visible").first()).toBeVisible())).toBeGreaterThan(10);
  expect(await assertVisibleFocus(page, `/scan/${scans.pump}/export`, h1)).toBeGreaterThan(3);
  expect(await assertVisibleFocus(page, `/scan/${scans.pump}/export/koinly`, h1)).toBeGreaterThan(3);
  expect(await assertVisibleFocus(page, `/scan/${scans.dead}/dead`, h1)).toBeGreaterThan(2);
  expect(await assertVisibleFocus(page, `/scan/${scans.dead}/dead/${deadMint}`, h1)).toBeGreaterThan(2);
});

test("reduced motion: the drawer does not slide when the system asks for less motion", async ({ page }) => {
  const url = `/scan/${scans.pump}?receipt=${receiptLeg}`;
  const duration = () => page.locator(".drawer-in").evaluate((el) => parseFloat(getComputedStyle(el).animationDuration));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(url);
  await expect(page.getByRole("dialog", { name: "Receipt" })).toBeVisible();
  expect(await duration(), "the drawer animates by default").toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url);
  await expect(page.getByRole("dialog", { name: "Receipt" })).toBeVisible();
  expect(await duration(), "no slide with reduced motion").toBe(0);
});

interface Screen {
  name: string;
  url: () => string;
  /** Runs after load, before the shot (e.g. open the picker). */
  act?: (page: Page) => Promise<void>;
  ready: (page: Page) => Promise<void>;
  setup?: (page: Page) => Promise<unknown>;
}

const h1Visible = (p: Page) => expect(p.getByRole("heading", { level: 1 })).toBeVisible();

/**
 * React has hydrated the page's main, every h1 and every input: it attaches its fiber to a server-rendered node in the
 * same step that compares the node's attributes with the client's props. A ready-wait met by the server HTML alone (an
 * h1, the dead pages' test ids) can pass before hydration; Playwright's screenshot then hides the caret by writing an
 * inline `caret-color` on every input, and React reports that as a hydration mismatch (BL-01 7505079694). Every screen
 * waits for this before its shot, as the screens whose ready-wait needs client-rendered rows already did implicitly.
 */
async function hydrated(p: Page): Promise<void> {
  await expect
    .poll(
      () =>
        p.evaluate(() => {
          const nodes = [...document.querySelectorAll("main, h1, input")];
          return nodes.length > 0 && nodes.every((n) => Object.keys(n).some((k) => k.startsWith("__reactFiber$")));
        }),
      { message: "React hydrated main, h1 and every input", timeout: 30_000 },
    )
    .toBe(true);
}
const rowsShown = (p: Page) => expect(p.locator("[data-testid=fix-row]:visible").first()).toBeVisible();
const drawerLoaded = (p: Page) => expect(p.locator("[data-testid=receipt-total], [data-testid=receipt-needs-review]").first()).toBeVisible({ timeout: 30_000 });

const SCREENS: Screen[] = [
  { name: "landing", url: () => "/", ready: h1Visible },
  {
    name: "landing-error",
    url: () => "/",
    act: async (p) => {
      await p.getByRole("textbox").first().fill("not-a-wallet");
      await p.locator("button[type=submit]").click();
    },
    ready: (p) => expect(p.getByTestId("wallet-error")).toBeVisible(),
  },
  {
    name: "progress",
    url: () => `/scan/${scans.pump}`,
    setup: async (p) => {
      const real = await json<Record<string, unknown>>(p, `/api/scans/${scans.pump}`);
      await p.route(STATUS_PATH, (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...real, status: "pricing", finishedAt: null }) }),
      );
    },
    ready: (p) => expect(p.getByTestId("scan-state")).toBeVisible(),
  },
  { name: "fix-list", url: () => `/scan/${scans.pump}`, ready: rowsShown },
  { name: "fix-list-partial", url: () => `/scan/${scans.pre2022}`, ready: rowsShown },
  { name: "fix-list-inr", url: () => `/scan/${scans.pump}?fiat=inr`, ready: (p) => expect(p.locator("[data-testid=fix-row]:visible").first()).toContainText("₹") },
  {
    name: "currency-picker-open",
    url: () => `/scan/${scans.pump}`,
    act: async (p) => {
      await rowsShown(p);
      await p.getByTestId("currency-picker").click();
    },
    ready: (p) => expect(p.getByRole("listbox")).toBeVisible(),
  },
  {
    name: "currency-picker-search",
    url: () => `/scan/${scans.pump}`,
    act: async (p) => {
      await rowsShown(p);
      await p.getByTestId("currency-picker").click();
      await p.getByTestId("currency-picker").fill("rea");
    },
    ready: (p) => expect(p.getByTestId("currency-option-brl")).toBeVisible(),
  },
  {
    name: "currency-picker-no-match",
    url: () => `/scan/${scans.pump}`,
    act: async (p) => {
      await rowsShown(p);
      await p.getByTestId("currency-picker").click();
      await p.getByTestId("currency-picker").fill("ghs");
    },
    ready: (p) => expect(p.getByText(/No currency matches/)).toBeVisible(),
  },
  { name: "receipt-drawer", url: () => `/scan/${scans.pump}?receipt=${receiptLeg}`, ready: drawerLoaded },
  { name: "receipt-drawer-inr", url: () => `/scan/${scans.pump}?fiat=inr&receipt=${receiptLeg}`, ready: (p) => expect(p.getByTestId("receipt-total")).toContainText("₹") },
  { name: "export", url: () => `/scan/${scans.pump}/export`, ready: h1Visible },
  {
    name: "export-koinly",
    url: () => `/scan/${scans.pump}/export/koinly`,
    ready: (p) => expect(p.locator("[data-testid=koinly-count], [data-testid=koinly-empty]").first()).toBeVisible({ timeout: 30_000 }),
  },
  {
    name: "currency-updating",
    url: () => `/scan/${scans.pump}`,
    act: async (p) => {
      await rowsShown(p);
      // Hold the INR response so the in-between state stays on screen.
      await p.route(/\/api\/scans\/[0-9a-z]{32}\/events/, (route) => (new URL(route.request().url()).searchParams.get("fiat") === "inr" ? new Promise<void>(() => undefined) : route.continue()));
      await pickCurrency(p, "inr");
    },
    ready: (p) => expect(p.getByTestId("currency-status")).toHaveText("Updating values to INR…"),
  },
  // EUR has no recorded FX responses: the background load finds nothing, so values stay in USD and say so.
  { name: "fx-missing", url: () => `/scan/${scans.pump}?fiat=eur`, ready: (p) => expect(p.getByTestId("fx-missing")).toBeVisible({ timeout: 30_000 }) },
  // M3-02's screens on the seeded records (4 dead tokens); the pump scan has none (its recording step had no responses).
  { name: "dead-list", url: () => `/scan/${scans.dead}/dead`, ready: (p) => expect(p.getByTestId("dead-list")).toBeVisible({ timeout: 30_000 }) },
  { name: "dead-list-empty", url: () => `/scan/${scans.pump}/dead`, ready: h1Visible },
  { name: "dead-record", url: () => `/scan/${scans.dead}/dead/${deadMint}`, ready: (p) => expect(p.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 }) },
];

test("hydration: the dead pages (records, none, one record) hydrate with no mismatch, with no screenshot taken", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("console", (m) => (m.type() === "error" ? errors.push(m.text()) : undefined));
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  for (const url of [`/scan/${scans.dead}/dead`, `/scan/${scans.pump}/dead`, `/scan/${scans.dead}/dead/${deadMint}`]) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await h1Visible(page);
      await hydrated(page);
      await page.waitForLoadState("networkidle");
    }
  }
  expect(errors, "no hydration mismatch or other console error on the dead pages").toEqual([]);
});

for (const screen of SCREENS) {
  test(`axe: ${screen.name} at 375/768/1440, light and dark: 0 serious/critical, no hydration error`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("console", (m) => (m.type() === "error" ? errors.push(m.text()) : undefined));
    await page.addInitScript(() => (sessionStorage.clear(), localStorage.clear()));
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.setViewportSize({ width, height: 900 });
        await screen.setup?.(page);
        await page.goto(screen.url());
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await screen.act?.(page);
        await screen.ready(page);
        await hydrated(page);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${screen.name} ${width} has no horizontal overflow`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: resolve(OUT, `${screen.name}-${width}-${theme}.png`), fullPage: !screen.name.startsWith("receipt") });
        const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        axeRuns.push({ screen: screen.name, width, theme, violations: result.violations, passes: result.passes.length });
        const blocking = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        expect(blocking.map((v) => `${screen.name} ${width} ${theme} ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
      }
    }
    expect(errors.filter((e) => /hydrat/i.test(e)), "no hydration mismatch").toEqual([]);
  });
}
