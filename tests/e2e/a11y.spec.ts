// M3-06 a11y pass, folded into the keyless e2e (M4-06): it runs against the app and replay server that
// playwright.config.ts's webServer starts (recorded real responses only, no key, an unrecorded request fails the run).
//   - two real public wallets scanned through POST /api/scans and the Workflow (Local World); the pre-2022 wallet's
//     recording step meets a declared 404 on its `tokens/multi` request (its dead-token responses are not recorded:
//     BL-01 7477347701), so its records list their facts in coverage and the scan ends `partial`;
//   - dead-market records from M3-01's recorded records (tests/helpers/seed-dead-records.ts).
// Covers: axe (WCAG 2.2 AA tags) with 0 serious/critical violations on every screen; keyboard paths (skip link, the
// currency combobox, the receipt drawer's focus trap); a visible focus ring on every tab stop; reduced motion; and
// AC1, USD → INR → BRL on a completed scan with no new scan and no CoinGecko call. Writes the design-review evidence:
// .review/M3-06/<screen>-<width>-<theme>.png, axe.json and currency-switch.json.
// In the public snapshot (no CoinGecko recordings, ADR 0016) only the screens that need no scan run.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { pickCurrency } from "../helpers/currency-picker";
import { WALLET_SCRIPTS } from "../helpers/helius-replay";
import { hydrated, injectOutage, json, seedDeadRecords, startScan, waitForRates, waitForTerminal } from "./harness";
import { REPLAY_URL } from "./ports";
import type { ReplaySummary } from "./replay-server";
import { hasCoingeckoRecordings, hasDeadRecordFixtures, RECORD_HINT } from "./replay-set";

const OUT = resolve(".review/M3-06");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const PUMP = WALLET_SCRIPTS["pumpfun-trader"]!;
const PRE2022 = WALLET_SCRIPTS["pre-dec-2022"]!;
const STATUS_PATH = /\/api\/scans\/[0-9a-hjkmnp-tv-z]{32}$/;
// The public snapshot after `pnpm fixtures:record` has the scans' recordings but not M3-01's dead-record ones.
const RECORDED = hasCoingeckoRecordings() && hasDeadRecordFixtures();

const axeRuns: Array<{ screen: string; width: number; theme: string; violations: unknown[]; passes: number }> = [];
const scans: { pump?: string; pre2022?: string; dead?: string } = {};
let receiptLeg: number | undefined;
let deadMint: string | undefined;

// CI runs this project as parallel jobs (.github/workflows/ci.yml): E2E_A11Y_PART="k/n" keeps the two setup tests
// (they create the scans and records every other test reads) and, round robin, every n-th of the tests after them.
// Unset, it runs everything.
const [PART, PARTS] = (process.env.E2E_A11Y_PART || "1/1").split("/").map(Number) as [number, number];
if (!(PARTS >= 1 && PART >= 1 && PART <= PARTS)) throw new Error(`E2E_A11Y_PART must be k/n, got "${process.env.E2E_A11Y_PART}"`);
let declared = 0;
/** Declares the test only in its part (the setup tests use `test`: every part needs them). */
function partTest(title: string, body: (fixtures: { page: Page }, info: TestInfo) => Promise<void> | void): void {
  if (declared++ % PARTS === PART - 1) test(title, body);
}

test.describe.configure({ mode: "serial" });
// en-IN in Asia/Kolkata: the zone reads "IST" and INR groups in lakhs, the locale the storyboard's INR switch shows.
test.use({ locale: "en-IN", timezoneId: "Asia/Kolkata" });

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
});

test.afterAll(() => {
  writeFileSync(resolve(OUT, "axe.json"), JSON.stringify(axeRuns, null, 2));
});

/** CoinGecko requests the replay server has answered so far (the "no CoinGecko call" check of AC1). */
const replayedCoingecko = async (): Promise<number> =>
  ((await (await fetch(`${REPLAY_URL}/__replay/summary`)).json()) as ReplaySummary).vendors.coingecko.requests;

test("real scans: two recorded public wallets, INR and BRL rates loaded", async ({ page }) => {
  test.skip(!RECORDED, RECORD_HINT);
  test.setTimeout(400_000);
  // Declared before the scans: the pre-2022 wallet's dead-token responses are not recorded (BL-01 7477347701), and EUR
  // has no recorded FX responses (the fx-missing screen). A 404, like a CoinGecko miss: no retry, breaker untouched.
  await injectOutage({ vendor: "coingecko", contains: "/tokens/multi/27G8MtK7", status: 404 });
  await injectOutage({ vendor: "coingecko", contains: "vs_currency=eur", status: 404 });
  scans.pump = await startScan(page, PUMP.address);
  expect(await waitForTerminal(page, scans.pump)).toBe("complete");
  scans.pre2022 = await startScan(page, PRE2022.address);
  expect(await waitForTerminal(page, scans.pre2022)).toBe("partial");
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
  test.skip(!RECORDED, RECORD_HINT);
  test.setTimeout(180_000);
  const seeded = seedDeadRecords();
  expect(seeded).toMatchObject({ mints: 5, dead: 4, misses: 0 });
  scans.dead = seeded.scanId;
  deadMint = seeded.deadMint ?? undefined;
  expect(deadMint).toBeDefined();
});

partTest("AC1: USD → INR → BRL on a completed scan: values change, no new scan, no CoinGecko call", async ({ page }) => {
  test.skip(!RECORDED, RECORD_HINT);
  test.setTimeout(150_000);
  const id = scans.pump!;
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/scans") posts += 1;
  });
  const before = { cgCalls: (await json<{ counters: { cgCalls: number } }>(page, `/api/scans/${id}`)).counters.cgCalls, upstream: await replayedCoingecko() };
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
  const after = { cgCalls: (await json<{ counters: { cgCalls: number } }>(page, `/api/scans/${id}`)).counters.cgCalls, upstream: await replayedCoingecko() };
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

partTest("keyboard: the currency combobox (open, search, move, pick, Escape)", async ({ page }) => {
  test.skip(!RECORDED, RECORD_HINT);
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

partTest("keyboard: skip link, then the receipt drawer traps focus, Escape closes and returns focus", async ({ page }) => {
  test.skip(!RECORDED, RECORD_HINT);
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

partTest("visible focus on every tab stop: start, fix list, export, Koinly flow, dead list and record", async ({ page }) => {
  test.skip(!RECORDED, RECORD_HINT);
  test.setTimeout(120_000);
  const h1 = (p: Page) => expect(p.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await assertVisibleFocus(page, "/", h1)).toBeGreaterThan(3);
  expect(await assertVisibleFocus(page, `/scan/${scans.pump}`, (p) => expect(p.locator("[data-testid=fix-row]:visible").first()).toBeVisible())).toBeGreaterThan(10);
  expect(await assertVisibleFocus(page, `/scan/${scans.pump}/export`, h1)).toBeGreaterThan(3);
  expect(await assertVisibleFocus(page, `/scan/${scans.pump}/export/koinly`, h1)).toBeGreaterThan(3);
  expect(await assertVisibleFocus(page, `/scan/${scans.dead}/dead`, h1)).toBeGreaterThan(2);
  expect(await assertVisibleFocus(page, `/scan/${scans.dead}/dead/${deadMint}`, h1)).toBeGreaterThan(2);
});

partTest("reduced motion: the drawer does not slide when the system asks for less motion", async ({ page }) => {
  test.skip(!RECORDED, RECORD_HINT);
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
    // The real counters of the finished scan: "{priced} of {total}" with its bar (BL-01 7443773741).
    ready: async (p) => {
      await expect(p.getByTestId("scan-state")).toBeVisible();
      await expect(p.getByTestId("priced-counter")).toHaveText(/^[\d,]+ of [\d,]+$/);
      await expect(p.getByRole("progressbar", { name: "Token movements priced" })).toBeVisible();
    },
  },
  {
    name: "progress-total-unknown",
    url: () => `/scan/${scans.pump}`,
    setup: async (p) => {
      const real = await json<Record<string, unknown>>(p, `/api/scans/${scans.pump}`);
      await p.route(STATUS_PATH, (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...real, status: "pricing", finishedAt: null, legsTotal: null }) }),
      );
    },
    // No total from the API: no "of {total}" and no bar, never an estimate.
    ready: async (p) => {
      await expect(p.getByTestId("priced-counter")).toHaveText(/^[\d,]+ so far$/);
      await expect(p.getByRole("progressbar", { name: "Token movements priced" })).toHaveCount(0);
    },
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

partTest("hydration: the dead pages (records, none, one record) hydrate with no mismatch, with no screenshot taken", async ({ page }) => {
  test.skip(!RECORDED, RECORD_HINT);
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
  partTest(`axe: ${screen.name} at 375/768/1440, light and dark: 0 serious/critical, no hydration error`, async ({ page }) => {
    test.skip(!RECORDED && !screen.name.startsWith("landing"), RECORD_HINT);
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
