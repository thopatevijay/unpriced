/**
 * M3-08: the dead-record print proof against the updated print rule (dead-tokens.md "Print"), with no live calls.
 *
 *   TEST_DATABASE_URL=postgres://…/unpriced pnpm tsx scripts/spikes/m3-08-print-proof.ts seed
 *   BASE_URL=http://localhost:3100 pnpm tsx scripts/spikes/m3-08-print-proof.ts print <scan-59d> <scan-340d> <scan-pre2022>
 *
 * seed: a scratch database `unpriced_m308_print` holding three scans recorded from the M3-01 CoinGecko recordings
 *   (tests/fixtures/coingecko/records, replayed: 0 credits). The first keeps SOLC's real record (59 daily points).
 *   In the second, SOLC's series is a LAYOUT FIXTURE: its real 59 daily values repeated, day by day, over the 340 days
 *   ending on its real last day. No real series of 300+ days was recorded and this ticket has no live budget; the
 *   fixture exists only to prove the print layout and is never shown in the product.
 *   The third is the M3-GATE case (BL-01 7505079694): SOLC's record in a wallet with history before December 2022
 *   (`3MT4Sd…`, which holds SOLC). Its scan is `pre_2022_gap`, so the footer prints the "History note"; SOLC's only leg
 *   is an `out` (the earlier `in` was never read), so the held amount and the value at the last trade are "Not known";
 *   and its tokens/multi source names 11 mints, as the real one did (that wallet's 11 tokens). The 11-mint request is a
 *   LAYOUT FIXTURE too: a copy of the recorded 5-mint receipt (same hash, time and links) whose path names 9 of the real
 *   request's mints (all that are in the recorded Helius pages of that wallet) and 2 other mints from those pages in
 *   place of the 2 that are not. Every address prints shortened to the same width, so the layout is the real one's.
 * print: for each scan's SOLC record, under print media: the computed font size of every fact, the disclaimer and
 *   the footer (each must be >= 11 pt) and of the series and sources (>= 7 pt), and `page.pdf()` on A4 (must be
 *   1 page) and Letter (a spill is accepted), with "Data by CoinGecko API" on every printed page (pdftotext). Writes
 *   .review/M3-08/record-<case>-<format>.pdf and print-proof.json, and exits non-zero when a rule fails.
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
const ATTRIBUTION = "Data by CoinGecko API";
/** The 3MT4Sd… wallet's tokens, sorted as the recording step sends them (see the header: 9 real, 2 stand-ins). */
const PRE2022_MULTI = [
  "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4",
  "4UVvSVdeth9mxpPe4nwwZseXPd2bqqDm4xVaJSve3DXw",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
  "62Ec8SaQ9yrBwV5mLK3f96DdJV4gZxwz2F6DE87U4tSt",
  "Bx1fDtvTN6NvE4kjdPHQXtmGSg582bZx9fGy4DQNMmAT",
  "DFL1zNkaGPWm1BqAVqRjCZvHmwTFrEaJtbzJWgseoNJh",
  "FVk7hoHvqAkdpNY5Zxr19WzVxd35jgHcaG4FNr1UUVn9",
  "Hp53XEtt4S8SvPCXarsLSdGfZBuUr5mMmZmX2DRNXQKp",
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
  "SRMuApVNdxXokk5GT7XD5cUUgXMBCoAz2LHeuAoKWRt",
  "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL",
];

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

type Probe = Awaited<ReturnType<typeof scratchDb>>["probe"];

/** Turns a recorded scan into the M3-GATE pre-2022 case (see the header). */
async function pre2022(probe: Probe, scan: string): Promise<void> {
  await probe.query("update scans set history_coverage = 'pre_2022_gap', history_coverage_reason = 'pre_2022_slot' where id = $1", [scan]);
  await probe.query("update legs set direction = 'out' from events where legs.event_id = events.id and events.scan_id = $1 and legs.mint = $2", [scan, MINTS.solc]);
  const rec = await probe.query<{ receipt_ids: number[]; fact_receipts: Record<string, number[]> }>(
    "select receipt_ids, fact_receipts from dead_records where scan_id = $1 and mint = $2",
    [scan, MINTS.solc],
  );
  const { receipt_ids: ids, fact_receipts: facts } = rec.rows[0]!;
  const multi = await probe.query<{ id: number }>("select id from receipts where id = any($1::bigint[]) and endpoint like '%/tokens/multi/%'", [ids]);
  const old = Number(multi.rows[0]!.id);
  const copy = await probe.query<{ id: number }>(
    `insert into receipts (endpoint, params, fetched_at, response_sha256, pool, dex, block, candle_ts, liquidity_usd, public_links)
     select regexp_replace(endpoint, '/tokens/multi/.*$', '/tokens/multi/' || $2), params, fetched_at, response_sha256, pool, dex, block, candle_ts, liquidity_usd, public_links
     from receipts where id = $1 returning id`,
    [old, PRE2022_MULTI.join(",")],
  );
  const swap = (xs: number[]) => xs.map((x) => (Number(x) === old ? Number(copy.rows[0]!.id) : x));
  const factsOut = Object.fromEntries(Object.entries(facts).map(([k, v]) => [k, swap(v)]));
  await probe.query("update dead_records set receipt_ids = $1::jsonb, fact_receipts = $2::jsonb where scan_id = $3 and mint = $4", [
    JSON.stringify(swap(ids)),
    JSON.stringify(factsOut),
    scan,
    MINTS.solc,
  ]);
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
  const pre = await recordScan();
  await pre2022(probe, pre);
  console.log(`DATABASE_URL=${process.env.DATABASE_URL}\nreal (59 days): ${real}\nlayout fixture (340 days): ${long}\npre-2022 wallet (history note, 11-mint source): ${pre}`);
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

/** The text of each page of a PDF (poppler's pdftotext). */
function pdfPages(file: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => execFileSync("pdftotext", ["-f", String(i + 1), "-l", String(i + 1), file, "-"], { encoding: "utf8" }));
}

async function print(base: string, scans: string[]): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ colorScheme: "light", timezoneId: "Asia/Kolkata", locale: "en-US" })).newPage();
  // tsx keeps function names with an `__name` helper that does not exist in the page.
  await page.addInitScript({ content: "globalThis.__name = (f) => f;" });
  const results: Record<string, unknown>[] = [];
  const failures: string[] = [];
  for (const scan of scans) {
    await page.goto(`${base}/scan/${scan}/dead/${MINTS.solc}`);
    await page.getByTestId("dead-record").waitFor();
    // After hydration: LocalTime then prints the local time next to UTC (the longer text, so the worst case).
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await page.emulateMedia({ media: "print" });
    const days = await page.evaluate(() => document.querySelectorAll('[data-testid="dead-series-table"] tbody tr').length);
    // The seeded 59/340-day scans have no coverage set, which prints the "Only part of this wallet's history" note.
    const historyNote = (await page.getByTestId("dead-history-note").count()) > 0 ? await page.getByTestId("dead-history-note").textContent() : null;
    const label = `${days}d${historyNote?.includes("December 2022") ? "-pre2022" : ""}`;
    const sizes = await fontSizes(page);
    const pages: Record<string, number> = {};
    const scale: Record<string, number> = {};
    const attributionOnEveryPage: Record<string, boolean> = {};
    const ruleWidthPt = await wordWidthPt(page, "Rule");
    for (const format of ["A4", "Letter"] as const) {
      const file = `${OUT}/record-${label}-${format.toLowerCase()}.pdf`;
      await page.pdf({ path: file, format, preferCSSPageSize: false });
      pages[format] = (readFileSync(file, "latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      scale[format] = Math.round((pdfWordWidthPt(file, "Rule") / ruleWidthPt) * 100) / 100;
      attributionOnEveryPage[format] = pdfPages(file, pages[format]!).every((text) => text.includes(ATTRIBUTION));
      if (!attributionOnEveryPage[format]) failures.push(`${label} ${format}: a page without "${ATTRIBUTION}"`);
    }
    if (pages.A4 !== 1) failures.push(`${label}: ${pages.A4} A4 pages (must be 1)`);
    // Chrome shrinks a page whose layout overflows the paper: computed sizes then overstate the printed ones.
    const factsPrintedMinPt = { A4: Math.round(sizes.factsMinPt! * scale.A4! * 10) / 10, Letter: Math.round(sizes.factsMinPt! * scale.Letter! * 10) / 10 };
    Object.assign(sizes, { factsPrintedMinPt, scale });
    await page.screenshot({ path: `${OUT}/record-${label}-print-media.png`, fullPage: true });
    await page.emulateMedia({ media: "screen" });
    if (factsPrintedMinPt.A4 < 11) failures.push(`${label}: facts print at ${factsPrintedMinPt.A4} pt on A4 (must be >= 11)`);
    if ((sizes.sourcesMinPt ?? 7) < 7 || (sizes.seriesMinPt ?? 7) < 7) failures.push(`${label}: a supporting table under 7 pt`);
    const r = { case: label, scan, mint: MINTS.solc, days, historyNote, ...sizes, pages, attributionOnEveryPage };
    console.log(JSON.stringify(r));
    results.push(r);
  }
  writeFileSync(`${OUT}/print-proof.json`, JSON.stringify(results, null, 2));
  await browser.close();
  if (failures.length > 0) throw new Error(`print rule failed:\n${failures.join("\n")}`);
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "seed") await seed();
else if (mode === "print" && args.length > 0) await print(process.env.BASE_URL ?? "http://localhost:3000", args);
else throw new Error("usage: m3-08-print-proof.ts seed | print <scan-id>…");
