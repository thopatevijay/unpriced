// M3-05 Koinly "Missing prices" file, end to end with no keys and no network (same harness as koinly-export.spec.ts):
//   - a fresh `unpriced_e2e_koinly_missing` database on the local docker Postgres (`make db-up`), migrated;
//   - recorded M0-03 Helius pages and M2-06 price-scan CoinGecko responses replayed;
//   - `next dev` on 3000 + PORT_OFFSET with a sentinel CoinGecko key.
// AC3: every request the browser makes while the fixture is dropped (start page) and added (fix list) is recorded;
// no body carries a Wallet ID or Description value and nothing is uploaded as multipart. AC5: the worker's parse
// time and the main thread's longest frame gap for the largest files. Writes .review/M3-05/: requests.json,
// timing.json, axe.json and <state>-<width>-<theme>.png.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { startScanReplayServer } from "../helpers/coingecko-scan-replay";
import { startMultiWalletReplayServer, WALLET_SCRIPTS } from "../helpers/helius-replay";

const OFFSET = Number(process.env.PORT_OFFSET ?? 0);
const APP_PORT = Number(process.env.E2E_PORT ?? 3000 + OFFSET);
const BASE_URL = `http://localhost:${APP_PORT}`;
const BASE_DB = process.env.TEST_DATABASE_URL ?? `postgres://postgres:postgres@localhost:${5432 + OFFSET}/unpriced`;
const E2E_DB = "unpriced_e2e_koinly_missing";
const OUT = resolve(".review/M3-05");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SENTINEL = `m305-sentinel-${randomBytes(12).toString("hex")}`;
const CG_DIRS = ["price-scan-3v1tqulu", "fx-scan-3v1tqulu"];
const PUMP = WALLET_SCRIPTS["pumpfun-trader"]!;
const SAMPLE = readFileSync("tests/fixtures/koinly/missing-rates-sample.csv", "utf8");
/** Values from the fixture's dropped columns: none may appear in any request. */
const PRIVATE = ["WALLET-ID-TEST-7", "DESC-TEST-", "KTX-TEST-", "cmd|"];

let server: ChildProcess | undefined;
let helius: Awaited<ReturnType<typeof startMultiWalletReplayServer>> | undefined;
let cg: Awaited<ReturnType<typeof startScanReplayServer>> | undefined;
const serverLog: string[] = [];
const axeRuns: Array<{ state: string; width: number; theme: string; violations: unknown[]; passes: number }> = [];
const requests: Array<{ phase: string; method: string; url: string; contentType: string | null; body: string | null }> = [];
let scanId = "";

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
  writeFileSync(resolve(OUT, "requests.json"), JSON.stringify(requests, null, 2));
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

function record(page: Page, phase: () => string): void {
  page.on("request", (r) => {
    if (!r.url().startsWith(BASE_URL)) return requests.push({ phase: phase(), method: r.method(), url: r.url(), contentType: r.headers()["content-type"] ?? null, body: r.postData() });
    if (/\/_next\/|__nextjs|\.(js|css|woff2?|svg|png|ico)(\?|$)/.test(r.url())) return;
    requests.push({ phase: phase(), method: r.method(), url: r.url().slice(BASE_URL.length), contentType: r.headers()["content-type"] ?? null, body: r.postData() });
  });
}

/** Drops `text` as a CSV file onto the Koinly zone (a real drag-and-drop event with a DataTransfer). */
async function drop(page: Page, text: string): Promise<void> {
  await page.getByTestId("koinly-zone").evaluate((zone, csv) => {
    const dt = new DataTransfer();
    dt.items.add(new File([csv], "koinly-missing-prices.csv", { type: "text/csv" }));
    zone.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    zone.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, text);
}

async function openZone(page: Page): Promise<void> {
  const details = page.getByTestId("koinly-drop").first();
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
}

async function waitForTerminal(page: Page, id: string, timeoutMs = 150_000): Promise<void> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; ) {
    const body = (await (await page.request.get(`/api/scans/${id}`)).json()) as { status: string };
    if (body.status === "complete" || body.status === "partial") return;
    if (body.status === "failed") throw new Error(`scan ${id} failed`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`scan ${id} did not finish:\n${serverLog.slice(-30).join("")}`);
}

test("AC3: dropping the file on the start page and scanning sends no Koinly column and no upload", async ({ page }) => {
  test.setTimeout(400_000);
  let phase = "start: load";
  record(page, () => phase);
  await page.goto("/");
  await openZone(page);
  phase = "start: drop file";
  await drop(page, SAMPLE);
  await expect(page.getByTestId("koinly-accepted")).toContainText("Read 23 rows. 2 rows were skipped");
  phase = "start: scan wallet";
  await page.getByLabel("Wallet address").fill(PUMP.address);
  await page.getByRole("button", { name: "Scan wallet" }).click();
  await page.waitForURL(/\/scan\/[a-z0-9]+$/, { timeout: 60_000 });
  scanId = new URL(page.url()).pathname.split("/").pop()!;
  await waitForTerminal(page, scanId);
  phase = "fix list: match";
  await page.reload();
  await expect(page.getByTestId("koinly-summary-line")).toContainText("Koinly errors", { timeout: 60_000 });
  // The file added again on the fix list, with the file input (the keyboard path).
  phase = "fix list: add file";
  await page.getByRole("button", { name: "Remove Koinly file" }).click();
  await openZone(page);
  await page.getByTestId("koinly-input").setInputFiles({ name: "missing.csv", mimeType: "text/csv", buffer: Buffer.from(SAMPLE) });
  await expect(page.getByTestId("koinly-summary-line")).toContainText("of your 21 Koinly errors", { timeout: 60_000 });
  phase = "fix list: filter";
  const filter = page.getByTestId("koinly-filter");
  const count = Number(/, (\d+)$/.exec((await filter.innerText()).trim())?.[1]);
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('tr[data-testid="fix-row"]')).toHaveCount(count);
  await expect(page.locator('tr[data-testid="fix-row"][data-koinly="true"]')).toHaveCount(count);
  for (const r of requests) {
    for (const secret of PRIVATE) expect(`${r.url} ${r.body ?? ""}`, `${r.method} ${r.url}`).not.toContain(secret);
    expect(r.contentType ?? "", `${r.method} ${r.url}`).not.toMatch(/multipart/i);
    expect(r.url.startsWith("/") || r.url.startsWith("ws:"), `request left the app: ${r.url}`).toBe(true);
  }
  // Nothing from the Koinly file in any request: no row's transaction hash appears either.
  const hashes = SAMPLE.split(/\r?\n/).slice(1).map((l) => l.split(",")[19]).filter((h): h is string => !!h && h.length > 60);
  for (const r of requests) for (const h of hashes) expect(`${r.url} ${r.body ?? ""}`).not.toContain(h);
});

/** A bulk-edit file of `rows` data rows (or as many as fit in `maxBytes`), cycling the fixture's rows. */
function bigFile(rows: number, maxBytes = Infinity): string {
  const [header, ...data] = SAMPLE.trimEnd().split(/\r?\n/);
  const out = [header!];
  let bytes = Buffer.byteLength(header!) + 2;
  for (let i = 0; i < rows; i++) {
    const line = data[i % data.length]!;
    bytes += Buffer.byteLength(line) + 2;
    if (bytes > maxBytes) break;
    out.push(line);
  }
  return `${out.join("\r\n")}\r\n`;
}

/**
 * Drops `text` and measures from the drop: time to the status line, longest gap between animation frames, long
 * tasks. The File is built in the page first, before the measurement starts, so the harness's own copy of a
 * multi-megabyte buffer into the page is not counted as the app's work.
 */
async function timeParse(page: Page, text: string, done: string) {
  await page.evaluate((csv) => {
    (window as unknown as { __file: File }).__file = new File([csv], "big.csv", { type: "text/csv" });
  }, text);
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __long: number[]; __stop: boolean };
    w.__gaps = [];
    w.__long = [];
    w.__stop = false;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(e.duration))).observe({ type: "longtask", buffered: false });
    let last = performance.now();
    const tick = (now: number) => {
      w.__gaps.push(now - last);
      last = now;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const t0 = Date.now();
  await page.getByTestId("koinly-zone").evaluate((zone) => {
    const dt = new DataTransfer();
    dt.items.add((window as unknown as { __file: File }).__file);
    zone.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.getByTestId(done)).toBeVisible({ timeout: 120_000 });
  const ms = Date.now() - t0;
  const m = await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __long: number[]; __stop: boolean };
    w.__stop = true;
    return { maxFrameGapMs: Math.round(Math.max(...w.__gaps)), longTasks: w.__long.map(Math.round) };
  });
  return { bytes: Buffer.byteLength(text), statusAfterMs: ms, ...m };
}

test("AC5: the largest files parse in the worker while the main thread keeps drawing frames", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await openZone(page);
  const atCap = bigFile(100_000, 5 * 1024 * 1024);
  const capRows = atCap.trimEnd().split("\r\n").length - 1;
  const timing = {
    atByteCap: { rows: capRows, ...(await timeParse(page, atCap, "koinly-accepted")) },
    hundredK: { rows: 100_000, ...(await timeParse(page, bigFile(100_000), "koinly-error")) },
  };
  await expect(page.getByTestId("koinly-error")).toContainText("larger than 5 MB or 100,000 rows");
  writeFileSync(resolve(OUT, "timing.json"), JSON.stringify(timing, null, 2));
  for (const t of Object.values(timing)) expect(t.maxFrameGapMs, JSON.stringify(t)).toBeLessThan(200);
  await page.getByRole("button", { name: "Remove Koinly file" }).click();
});

async function shoot(page: Page, state: string, url: string, ready: (p: Page) => Promise<void>, widths: readonly number[] = WIDTHS) {
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await ready(page);
      await page.screenshot({ path: resolve(OUT, `${state}-${width}-${theme}.png`), fullPage: true });
      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      axeRuns.push({ state, width, theme, violations: axe.violations, passes: axe.passes.length });
    }
  }
}

const clear = (p: Page) => p.evaluate(() => sessionStorage.clear());

/** Adds the fixture on the start page (kept in this tab's session storage for the fix-list shots). */
async function addSample(page: Page): Promise<void> {
  await page.goto("/");
  await openZone(page);
  await drop(page, SAMPLE);
  await expect(page.getByTestId("koinly-accepted")).toBeVisible();
}

test("design evidence: start and fix-list states", async ({ page }) => {
  test.setTimeout(900_000);
  const fix = `/scan/${scanId}`;
  await shoot(page, "start-closed", "/", async (p) => {
    await clear(p);
    await p.reload();
    await expect(p.getByTestId("koinly-drop")).toBeVisible();
  });
  await shoot(page, "start-partial", "/", async (p) => {
    await clear(p);
    await p.reload();
    await openZone(p);
    await drop(p, SAMPLE);
    await expect(p.getByTestId("koinly-accepted")).toBeVisible();
  });
  await shoot(page, "start-error", "/", async (p) => {
    await clear(p);
    await p.reload();
    await openZone(p);
    await drop(p, "Date,Rate\r\n2026-12-05 12:00:00,1\r\n");
    await expect(p.getByTestId("koinly-error")).toBeVisible();
  });
  const clean = SAMPLE.split("\r\n").filter((l) => !/^KTX-TEST-002[23],/.test(l)).join("\r\n");
  await shoot(page, "start-accepted", "/", async (p) => {
    await clear(p);
    await p.reload();
    await openZone(p);
    await drop(p, clean);
    await expect(p.getByTestId("koinly-accepted")).toContainText("21 rows read. The file stays on your device.");
  });
  const huge = bigFile(100_000);
  await shoot(page, "start-too-large", "/", async (p) => {
    await clear(p);
    await p.reload();
    await openZone(p);
    await drop(p, huge);
    await expect(p.getByTestId("koinly-error")).toContainText("larger than 5 MB");
  });
  await addSample(page);
  await shoot(page, "fix-matched", fix, async (p) => {
    await expect(p.getByTestId("koinly-summary-line")).toBeVisible({ timeout: 60_000 });
    await p.getByTestId("koinly-unmatched").locator("summary").click();
  });
  await shoot(page, "fix-filter", fix, async (p) => {
    await expect(p.getByTestId("koinly-summary-line")).toBeVisible({ timeout: 60_000 });
    await p.getByTestId("koinly-filter").click();
  });
  await shoot(page, "fix-no-file", fix, async (p) => {
    await clear(p);
    await p.reload();
    await expect(p.getByTestId("fix-row").first()).toBeAttached({ timeout: 60_000 });
  });
  // loading and error of the matching step (the events reads delayed / failing), with the file present.
  await addSample(page);
  await page.route("**/events?*view=spam*", async (r) => {
    await new Promise((res) => setTimeout(res, 60_000));
    await r.continue().catch(() => undefined);
  });
  await shoot(page, "fix-matching", fix, async (p) => expect(p.getByText("Matching your Koinly rows to this scan…")).toBeVisible({ timeout: 30_000 }), WIDTHS);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route("**/events?*view=spam*", (r) => r.fulfill({ status: 500, body: "{}" }));
  await shoot(page, "fix-match-error", fix, async (p) => expect(p.getByTestId("koinly-match-error")).toBeVisible({ timeout: 30_000 }), WIDTHS);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
