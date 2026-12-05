// M1-04: screenshots and axe for the static design specimen (docs/design/specimen.html).
// Writes .review/M1-04/specimen-<width>-<theme>.png and .review/M1-04/axe.json (gitignored review
// evidence for ui-reviewer). Opened over file://, so it needs no server, port or key.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const OUT = resolve(".review/M1-04");
const SPECIMEN = pathToFileURL(resolve("docs/design/specimen.html")).href;
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

type AxeRun = { width: number; theme: string; violations: unknown[]; passes: number; incomplete: number };
const runs: AxeRun[] = [];

test.describe.configure({ mode: "serial" });

test.beforeAll(() => mkdirSync(OUT, { recursive: true }));

test.afterAll(() => writeFileSync(resolve(OUT, "axe.json"), JSON.stringify(runs, null, 2)));

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`specimen ${width}px ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${SPECIMEN}?theme=${theme}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      // tokens.css really loaded: the page colour comes from the --page token, never the UA default.
      const tokens = await page.evaluate(() => {
        const css = getComputedStyle(document.documentElement);
        return { page: css.getPropertyValue("--page").trim(), bg: getComputedStyle(document.body).backgroundColor };
      });
      expect(tokens.page, "--page token defined").toMatch(/^#[0-9a-f]{6}$/i);
      expect(tokens.bg, "body background is not the UA default").not.toBe("rgba(0, 0, 0, 0)");

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, "no horizontal overflow").toBeLessThanOrEqual(0);

      await page.screenshot({ path: resolve(OUT, `specimen-${width}-${theme}.png`), fullPage: true });

      const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      runs.push({
        width,
        theme,
        violations: result.violations,
        passes: result.passes.length,
        incomplete: result.incomplete.length,
      });
      const blocking = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(blocking.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
    });
  }
}
