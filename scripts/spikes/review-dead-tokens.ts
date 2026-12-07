/**
 * M3-02: design-review evidence and the print proof for the dead-token screens, against a running app.
 *
 *   BASE_URL=http://localhost:3100 pnpm tsx scripts/spikes/review-dead-tokens.ts <scan-id> <mint> [<empty-scan-id>]
 *
 * Writes to .review/M3-02/: screenshots of the list and the record at 375 / 768 / 1440 in light and dark (plus the
 * empty and not-found states), axe.json, and record-a4.pdf / record-letter.pdf from `page.pdf()`. Prints, per PDF,
 * its page count and the buttons still visible under print media (both must be 1 and 0). Loading states are captured
 * by delaying the RSC requests of a client navigation; keyboard focus on the record's first controls is captured too.
 * With ONLY=error (app started with an unreachable DATABASE_URL) it captures only the load-error state.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "@playwright/test";
import { Client } from "pg";

const [scanId, mint, emptyScanId] = process.argv.slice(2);
if (!scanId || !mint) throw new Error("usage: review-dead-tokens.ts <scan-id> <mint> [<empty-scan-id>]");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = resolve(".review/M3-02");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
mkdirSync(OUT, { recursive: true });

const screens: [string, string][] = [
  ["list", `/scan/${scanId}/dead`],
  ["record", `/scan/${scanId}/dead/${mint}`],
  ...(emptyScanId ? ([["empty", `/scan/${emptyScanId}/dead`]] as [string, string][]) : []),
  ["not-found", `/scan/${scanId}/dead/So11111111111111111111111111111111111111112`],
];

async function setTheme(page: Page, theme: string): Promise<void> {
  await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
}

const browser = await chromium.launch();
if (process.env.ONLY === "error") {
  for (const theme of THEMES) {
    const page = await (await browser.newContext({ colorScheme: theme })).newPage();
    for (const [name, path] of [["error-list", `/scan/${scanId}/dead`], ["error-record", `/scan/${scanId}/dead/${mint}`]] as const) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
        await setTheme(page, theme);
        await page.screenshot({ path: `${OUT}/${name}-${width}-${theme}.png`, fullPage: true });
      }
    }
  }
  await browser.close();
  process.exit(0);
}
const axeRuns: unknown[] = [];
for (const theme of THEMES) {
  const context = await browser.newContext({ colorScheme: theme });
  const page = await context.newPage();
  for (const [name, path] of screens) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
      await setTheme(page, theme);
      await page.screenshot({ path: `${OUT}/${name}-${width}-${theme}.png`, fullPage: true });
      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      axeRuns.push({ state: name, width, theme, violations: axe.violations, passes: axe.passes.length });
    }
  }
  // Loading: the app's database read is held by a table lock (LOCK_DB_URL, the app's local database), so the
  // streamed loading UI stays on screen.
  if (process.env.LOCK_DB_URL) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      for (const [name, path] of [["loading-list", `/scan/${scanId}/dead`], ["loading-record", `/scan/${scanId}/dead/${mint}`]] as const) {
        const lock = new Client({ connectionString: process.env.LOCK_DB_URL });
        await lock.connect();
        await lock.query("BEGIN; LOCK TABLE scans IN ACCESS EXCLUSIVE MODE");
        const nav = page.goto(`${BASE}${path}`, { waitUntil: "commit" });
        await page.getByTestId("dead-loading").waitFor({ timeout: 20_000 });
        await setTheme(page, theme);
        await page.screenshot({ path: `${OUT}/${name}-${width}-${theme}.png`, fullPage: true });
        await lock.query("ROLLBACK");
        await lock.end();
        await nav;
      }
    }
  }
  // Keyboard focus: Tab to the first focusable controls of the record (focus ring visible).
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto(`${BASE}/scan/${scanId}/dead/${mint}`, { waitUntil: "networkidle" });
  await setTheme(page, theme);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
  await page.screenshot({ path: `${OUT}/focus-record-768-${theme}.png` });
  if (theme === "light") {
    // The record's series table, opened (keyboard path: the <details> summary).
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(`${BASE}/scan/${scanId}/dead/${mint}`, { waitUntil: "networkidle" });
    await page.getByText("Show as table").click();
    await page.screenshot({ path: `${OUT}/record-table-open-768-light.png`, fullPage: true });
  }
  await context.close();
}
writeFileSync(`${OUT}/axe.json`, `${JSON.stringify(axeRuns, null, 1)}\n`);
const violations = (axeRuns as { violations: unknown[] }[]).reduce((n, r) => n + r.violations.length, 0);
console.log(`axe: ${axeRuns.length} runs, ${violations} violations`);

const page = await (await browser.newContext({ colorScheme: "light" })).newPage();
await page.goto(`${BASE}/scan/${scanId}/dead/${mint}`, { waitUntil: "networkidle" });
await page.emulateMedia({ media: "print" });
const visibleButtons = await page.locator("button:visible").count();
await page.screenshot({ path: `${OUT}/record-print-media.png`, fullPage: true });
for (const format of ["A4", "Letter"] as const) {
  const file = `${OUT}/record-${format.toLowerCase()}.pdf`;
  await page.pdf({ path: file, format, preferCSSPageSize: false });
  const pages = (readFileSync(file, "latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  console.log(`${format}: ${pages} page(s), ${visibleButtons} visible button(s) under print media -> ${file}`);
}
await browser.close();
