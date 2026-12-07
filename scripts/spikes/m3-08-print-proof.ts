/**
 * M3-08: the dead-record print proof against the updated print rule (dead-tokens.md "Print"), with no live calls.
 *
 *   TEST_DATABASE_URL=postgres://…/unpriced pnpm tsx scripts/spikes/m3-08-print-proof.ts seed
 *   BASE_URL=http://localhost:3100 pnpm tsx scripts/spikes/m3-08-print-proof.ts print <scan-59d> <scan-340d>
 *
 * seed: a scratch database `unpriced_m308_print` holding two scans recorded from the M3-01 CoinGecko recordings
 *   (tests/fixtures/coingecko/records, replayed: 0 credits). The first keeps SOLC's real record (59 daily points).
 *   In the second, SOLC's series is a LAYOUT FIXTURE: its real 59 daily values repeated, day by day, over the 340 days
 *   ending on its real last day. No real series of 300+ days was recorded and this ticket has no live budget; the
 *   fixture exists only to prove the print layout and is never shown in the product.
 * print: for each scan's SOLC record, under print media: the computed font size of every fact, the disclaimer and
 *   the footer (each must be >= 11 pt) and of the series and sources (>= 7 pt), and `page.pdf()` on A4 (must be
 *   1 page) and Letter (a spill is accepted). Writes .review/M3-08/record-<n>d-<format>.pdf and print-proof.json.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { runRecording } from "@/workflows/record";
import { scanReplayFetch } from "../../tests/helpers/coingecko-scan-replay";
import { FIXTURES, log, MINTS, RECORDED_AT, replayMarket, scanWithMints, scratchDb } from "../../tests/records/helpers";

const OUT = resolve(".review/M3-08");
const DAY_MS = 86_400_000;

async function recordScan(): Promise<string> {
  const db = getDb();
  const id = await scanWithMints(db, Object.values(MINTS));
  await runRecording({ db, market: replayMarket(db, id, scanReplayFetch(FIXTURES).fetch), log, now: () => RECORDED_AT, concurrency: 1 }, id);
  await db.execute(sql`update scans set status = 'complete' where id = ${id}`);
  return id;
}

/** The real series' values, repeated over `days` consecutive days ending on its last real day (layout fixture). */
function tiled(series: Array<{ day: string; volumeUsd: string; reserveUsd: string | null }>, days: number) {
  const last = Date.parse(`${series.at(-1)!.day}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => {
    const src = series[(series.length - days + i + days * series.length) % series.length]!;
    return { day: new Date(last - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10), volumeUsd: src.volumeUsd, reserveUsd: src.reserveUsd };
  });
}

async function seed(): Promise<void> {
  const base = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/unpriced";
  const { admin, probe } = await scratchDb("unpriced_m308_print", base);
  const real = await recordScan();
  const long = await recordScan();
  type Point = { day: string; volumeUsd: string; reserveUsd: string | null };
  const row = await probe.query<{ liquidity_series: Point[] }>("select liquidity_series from dead_records where scan_id = $1 and mint = $2", [long, MINTS.solc]);
  const series = tiled(row.rows[0]!.liquidity_series, 340);
  await probe.query("update dead_records set liquidity_series = $1::jsonb where scan_id = $2 and mint = $3", [JSON.stringify(series), long, MINTS.solc]);
  console.log(`DATABASE_URL=${process.env.DATABASE_URL}\nreal (59 days): ${real}\nlayout fixture (340 days): ${long}`);
  await probe.end();
  await admin.end();
  process.exit(0);
}

/** Computed font sizes (pt) under print media for the facts and for the supporting tables. */
async function fontSizes(page: Page) {
  return page.evaluate(() => {
    const pt = (el: Element) => (parseFloat(getComputedStyle(el).fontSize) * 72) / 96;
    const shown = (el: Element): boolean => {
      for (let e: Element | null = el; e; e = e.parentElement) if (getComputedStyle(e).display === "none") return false;
      return true;
    };
    // Elements that print their own text. A link set to font-size 0 prints only its URL (`::after`), measured as such.
    const texts = (sel: string) =>
      [...document.querySelectorAll(sel)]
        .flatMap((root) => [root, ...root.querySelectorAll("*")])
        .filter((el) => shown(el) && pt(el) > 0 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim() !== ""));
    const afters = (sel: string) =>
      [...document.querySelectorAll(`${sel} a[href^="http"]`)].filter(shown).map((a) => (parseFloat(getComputedStyle(a, "::after").fontSize) * 72) / 96);
    const min = (els: Element[], extra: number[] = []) => {
      const all = [...els.map(pt), ...extra];
      return all.length ? Math.round(Math.min(...all) * 10) / 10 : null;
    };
    const facts = texts('[data-testid="dead-facts"], [data-testid="dead-disclaimer"], .dead-print-footer');
    return {
      factsMinPt: min(facts, afters('.dead-print-footer')),
      factsCount: facts.length,
      factsUnder11: facts.filter((el) => pt(el) < 11).map((el) => `${el.tagName.toLowerCase()}.${el.className} ${pt(el)}pt: ${(el.textContent ?? "").trim().slice(0, 40)}`),
      seriesMinPt: min(texts(".area-series")),
      sourcesMinPt: min(texts('[data-testid="dead-sources"]'), afters('[data-testid="dead-sources"]')),
      seriesShown: document.querySelectorAll(".print-series li").length,
      seriesNote: document.querySelector('[data-testid="dead-print-series-note"]')?.textContent ?? null,
    };
  });
}

/** Width (pt) of the first "Rule met" label's leading `word` in the page, under print media. */
async function wordWidthPt(page: Page, word: string): Promise<number> {
  return page.evaluate((w) => {
    const dt = [...document.querySelectorAll('[data-testid="dead-facts"] dt')].find((d) => d.textContent!.startsWith(w))!;
    const walker = document.createTreeWalker(dt, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent!.indexOf(w);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(n, i);
      range.setEnd(n, i + w.length);
      return (range.getBoundingClientRect().width * 72) / 96;
    }
    throw new Error(`no "${w}" in the Rule met label`);
  }, word);
}

/** Width (pt) of the first `word` in the PDF's text layer (poppler's pdftotext). */
function pdfWordWidthPt(file: string, word: string): number {
  const xml = execFileSync("pdftotext", ["-bbox", file, "-"], { encoding: "utf8" });
  const m = new RegExp(`xMin="([\\d.]+)"[^>]*xMax="([\\d.]+)"[^>]*>${word}<`).exec(xml);
  if (!m) throw new Error(`no "${word}" in ${file}`);
  return Number(m[2]) - Number(m[1]);
}

async function print(base: string, scans: string[]): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ colorScheme: "light", timezoneId: "Asia/Kolkata", locale: "en-US" })).newPage();
  // tsx keeps function names with an `__name` helper that does not exist in the page.
  await page.addInitScript({ content: "globalThis.__name = (f) => f;" });
  const results: Record<string, unknown>[] = [];
  for (const scan of scans) {
    await page.goto(`${base}/scan/${scan}/dead/${MINTS.solc}`);
    await page.getByTestId("dead-record").waitFor();
    // After hydration: LocalTime then prints the local time next to UTC (the longer text, so the worst case).
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await page.emulateMedia({ media: "print" });
    const days = await page.evaluate(() => document.querySelectorAll('[data-testid="dead-series-table"] tbody tr').length);
    const sizes = await fontSizes(page);
    const pages: Record<string, number> = {};
    const scale: Record<string, number> = {};
    const ruleWidthPt = await wordWidthPt(page, "Rule");
    for (const format of ["A4", "Letter"] as const) {
      const file = `${OUT}/record-${days}d-${format.toLowerCase()}.pdf`;
      await page.pdf({ path: file, format, preferCSSPageSize: false });
      pages[format] = (readFileSync(file, "latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      scale[format] = Math.round((pdfWordWidthPt(file, "Rule") / ruleWidthPt) * 100) / 100;
    }
    // Chrome shrinks a page whose layout overflows the paper: computed sizes then overstate the printed ones.
    Object.assign(sizes, { factsPrintedMinPt: { A4: Math.round(sizes.factsMinPt! * scale.A4! * 10) / 10, Letter: Math.round(sizes.factsMinPt! * scale.Letter! * 10) / 10 }, scale });
    await page.screenshot({ path: `${OUT}/record-${days}d-print-media.png`, fullPage: true });
    await page.emulateMedia({ media: "screen" });
    const r = { scan, mint: MINTS.solc, days, ...sizes, pages };
    console.log(JSON.stringify(r));
    results.push(r);
  }
  writeFileSync(`${OUT}/print-proof.json`, JSON.stringify(results, null, 2));
  await browser.close();
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "seed") await seed();
else if (mode === "print" && args.length > 0) await print(process.env.BASE_URL ?? "http://localhost:3000", args);
else throw new Error("usage: m3-08-print-proof.ts seed | print <scan-id>…");
