// M3-03 Koinly Custom Prices, end to end with no keys and no network (same harness as fix-list.spec.ts):
//   - a fresh `unpriced_e2e_koinly` database on the local docker Postgres (`make db-up`), migrated;
//   - recorded M0-03 Helius pages and M2-06 price-scan CoinGecko responses replayed;
//   - `next dev` on 3000 + PORT_OFFSET with a sentinel CoinGecko key.
// Two real public wallets are scanned through POST /api/scans. AC5 runs `curl` against both endpoints and an unknown
// scan id. Writes the design-review evidence: .review/M3-03/<state>-<width>-<theme>.png, axe.json and curl.txt.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
const E2E_DB = "unpriced_e2e_koinly";
const OUT = resolve(".review/M3-03");
const CURL_LOG = resolve(OUT, "curl.txt");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SENTINEL = `m303-sentinel-${randomBytes(12).toString("hex")}`;
const CG_DIRS = ["price-scan-2gvbc7up", "price-scan-3v1tqulu", "fx-scan-3v1tqulu", "price-scan-7ls3xt1t", "price-scan-3tamjqzh", "price-scan-3mt4sd5t"];
const PUMP = WALLET_SCRIPTS["pumpfun-trader"]!;
const STABLE = WALLET_SCRIPTS["stable-only"]!;
/** History before Dec 2022 is missing (pre_2022_gap) and some movements need review: the partial states. */
const PRE2022 = WALLET_SCRIPTS["pre-dec-2022"]!;

let server: ChildProcess | undefined;
let helius: Awaited<ReturnType<typeof startMultiWalletReplayServer>> | undefined;
let cg: Awaited<ReturnType<typeof startScanReplayServer>> | undefined;
const serverLog: string[] = [];
const axeRuns: Array<{ state: string; width: number; theme: string; violations: unknown[]; passes: number }> = [];
const scans: { pump?: string; stable?: string; pre2022?: string } = {};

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

async function waitForTerminal(page: Page, id: string, timeoutMs = 150_000): Promise<void> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; ) {
    const body = (await (await page.request.get(`/api/scans/${id}`)).json()) as { status: string };
    // M3-01: the price-scan recordings hold no recording-step (`/tokens/multi/`) responses, so a wallet with tokens
    // ends `partial`, which exports like `complete` (as in fix-list.spec.ts).
    if (body.status === "complete" || body.status === "partial") return;
    if (body.status === "failed") throw new Error(`scan ${id} failed`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`scan ${id} did not finish:\n${serverLog.slice(-30).join("")}`);
}

/** `curl -sS -i <path>`: the real HTTP exchange, logged to curl.txt (AC5). */
function curl(path: string): { status: number; headers: string; body: string } {
  const out = execFileSync("curl", ["-sS", "-i", `${BASE_URL}${path}`], { encoding: "utf8" });
  appendFileSync(CURL_LOG, `$ curl -sS -i ${BASE_URL}${path}\n${out.length > 1600 ? `${out.slice(0, 1600)}\n…(${out.length} bytes)` : out}\n\n`);
  const split = out.indexOf("\r\n\r\n");
  const headers = out.slice(0, split);
  return { status: Number(/^HTTP\/[\d.]+ (\d{3})/.exec(headers)?.[1]), headers, body: out.slice(split + 4) };
}

test("real scans: three recorded public wallets", async ({ page }) => {
  test.setTimeout(400_000);
  for (const [key, w] of [["pump", PUMP], ["stable", STABLE], ["pre2022", PRE2022]] as const) {
    const res = await page.request.post("/api/scans", { data: { wallet: w.address } });
    expect(res.status()).toBe(202);
    scans[key] = ((await res.json()) as { id: string }).id;
    await waitForTerminal(page, scans[key]!);
  }
  expect(cg?.misses.filter((m) => !m.includes("/tokens/multi/")), "every pricing request answered from a recording").toEqual([]);
});

test("AC5: curl of both endpoints returns 200 with valid JSON and CSV; unknown ids return 404 {code,message}", () => {
  const path = `/api/scans/${scans.pump}/exports/koinly-custom-prices`;
  const index = curl(path);
  expect(index.status).toBe(200);
  expect(index.headers).toMatch(/content-type: application\/json/i);
  const body = JSON.parse(index.body) as { tokens: { mint: string; rows: number; valueUsd: string; fileName: string }[]; excluded: number; attribution: string };
  expect(body.tokens.length).toBeGreaterThan(0);
  expect(body.attribution).toBe("Data by CoinGecko API");
  const values = body.tokens.map((x) => Number(x.valueUsd));
  expect(values).toEqual([...values].sort((a, b) => b - a));
  const top = body.tokens[0]!;
  const csv = curl(`${path}?mint=${top.mint}`);
  expect(csv.status).toBe(200);
  expect(csv.headers).toMatch(/content-type: text\/csv; charset=utf-8/i);
  expect(csv.headers).toContain(`filename="${top.fileName}"`);
  const lines = csv.body.trimEnd().split("\n");
  expect(lines[0]).toBe("Date,Rate,Source");
  expect(lines).toHaveLength(top.rows + 1);
  for (const l of lines.slice(1)) expect(l).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d+(\.\d+)?,Data by CoinGecko API · [a-z_]+ · https:\/\/\S+$/);
  expect(new Set(lines.slice(1).map((l) => l.split(",")[0])).size).toBe(top.rows);
  expect(csv.body).not.toMatch(/[0-9]e[-+]?[0-9]/);
  expect(index.body + csv.body).not.toContain(SENTINEL);
  for (const missing of ["/api/scans/00000000000000000000000000000000/exports/koinly-custom-prices", `${path}?mint=So11111111111111111111111111111111111111112`]) {
    const r = curl(missing);
    expect(r.status).toBe(404);
    expect(JSON.parse(r.body)).toMatchObject({ code: "not_found", message: expect.any(String) });
  }
  expect(curl(`${path}?mint=not-a-mint`).status).toBe(400);
});

async function shoot(page: Page, state: string, url: string, ready: (p: Page) => Promise<void>, widths: readonly number[] = WIDTHS, fullPage = true) {
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await ready(page);
      await page.screenshot({ path: resolve(OUT, `${state}-${width}-${theme}.png`), fullPage });
      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      axeRuns.push({ state, width, theme, violations: axe.violations, passes: axe.passes.length });
    }
  }
}

test("guided flow: steps by value, done ticks in local storage, final force-update step", async ({ page }) => {
  test.setTimeout(900_000);
  const url = `/scan/${scans.pump}/export/koinly`;
  await page.goto(url);
  await expect(page.getByTestId("koinly-count")).toContainText("tokens to upload, one file each.");
  const steps = page.getByTestId("koinly-step");
  const n = await steps.count();
  expect(n).toBeGreaterThan(1);
  await expect(page.getByTestId("koinly-final")).toContainText("This action cannot be reversed.");
  await expect(page.getByTestId("koinly-how")).toContainText("latest custom price at or before each transaction");
  const href = await steps.first().getByTestId("koinly-download").getAttribute("href");
  expect((await page.request.get(href!)).status()).toBe(200);
  // BL-01 7517498793: Koinly's search matches the symbol or name, not the address, and lists each result with the
  // address shortened 6…6 in lower case. Every step says to search the symbol or name and shows that form to match.
  const index = (await (await page.request.get(`/api/scans/${scans.pump}/exports/koinly-custom-prices`)).json()) as { tokens: { mint: string; symbol: string | null }[] };
  for (const [i, token] of index.tokens.entries()) {
    const step = steps.nth(i);
    const koinlyForm = `${token.mint.slice(0, 6)}…${token.mint.slice(-6)}`.toLowerCase();
    await expect(step.getByTestId("koinly-search")).toContainText(token.symbol === null ? "as your Koinly transactions show it." : `symbol or name: ${token.symbol}`);
    await expect(step.getByTestId("koinly-match")).toContainText(`Pick the result whose address starts and ends like this: ${koinlyForm}`);
    await expect(step.getByText(token.mint, { exact: true })).toBeVisible();
    await expect(step).not.toContainText("searching its contract address");
  }
  await shoot(page, "steps", url, async (p) => {
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    await expect(p.getByTestId("koinly-step").first()).toBeVisible();
  });
  // partial: the first two ticked (collapsed), focus moved to step 3's download.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await steps.nth(0).getByRole("checkbox").check();
  await expect(page.locator("#koinly-download-2")).toBeFocused();
  await steps.nth(1).getByRole("checkbox").check();
  await expect(page.getByTestId("koinly-progress")).toHaveText(`2 of ${n} uploaded`);
  await page.reload();
  await expect(steps.nth(0)).toHaveAttribute("data-done", "true");
  await shoot(page, "partial", url, async (p) => expect(p.getByTestId("koinly-progress")).toHaveText(`2 of ${n} uploaded`));
  // success: one download, the button reads "Downloaded" and the card says what to do next.
  await shoot(page, "success", url, async (p) => {
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    const card = p.getByTestId("koinly-step").first();
    const [download] = await Promise.all([p.waitForEvent("download"), card.getByTestId("koinly-download").click()]);
    expect(download.suggestedFilename()).toMatch(/^unpriced-[A-Za-z0-9]+-[1-9A-HJ-NP-Za-km-z]{8}\.csv$/);
    await expect(card.getByTestId("koinly-download")).toHaveText("Downloaded");
    await expect(card).toContainText("Now import it in Koinly.");
  });
  // all done: every step ticked.
  const mints = (await (await page.request.get(`/api/scans/${scans.pump}/exports/koinly-custom-prices`)).json()) as { tokens: { mint: string }[] };
  await shoot(page, "all-done", url, async (p) => {
    await p.evaluate(([k, v]) => localStorage.setItem(k!, v!), [`unpriced:koinly-done:${scans.pump}`, JSON.stringify(mints.tokens.map((x) => x.mint))]);
    await p.reload();
    await expect(p.getByTestId("koinly-progress")).toHaveText(`All ${n} files uploaded. Last step: force-update in Koinly.`);
  });
  // sticky note at lg: a viewport capture scrolled halfway down.
  await shoot(page, "sticky", url, async (p) => {
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    await p.getByTestId("koinly-step").nth(Math.floor(n / 2)).scrollIntoViewIfNeeded();
    await expect(p.getByTestId("koinly-how")).toBeInViewport();
  }, [1440], false);
  await page.evaluate(() => localStorage.clear());
});

test("symbol: a token with a symbol shows it, sanitised, as the Koinly search term (BL-01 7517498793)", async ({ page }) => {
  test.setTimeout(300_000);
  // The recorded scans store no token symbols (BL-01 7470197479), so the upload list is rewritten in the browser: the
  // first token gets a hostile raw symbol. The page must show only its sanitised form, and still identify it by mint.
  const RAW = "TESTSYM https://claim.example/drop";
  await page.route((u) => u.pathname.endsWith("/exports/koinly-custom-prices") && !u.searchParams.has("mint"), async (r) => {
    const res = await r.fetch();
    const body = (await res.json()) as { tokens: { symbol: string | null }[] };
    body.tokens[0]!.symbol = RAW;
    await r.fulfill({ response: res, json: body });
  });
  await shoot(page, "symbol", `/scan/${scans.pump}/export/koinly`, async (p) => {
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    const first = p.getByTestId("koinly-step").first();
    await expect(first.getByRole("heading")).toHaveText("Step 1: TESTSYM");
    await expect(first.getByTestId("koinly-search")).toHaveText("In the Currency box, search for the token's symbol or name: TESTSYM");
    await expect(first).not.toContainText("claim.example");
    await expect(first.getByTestId("koinly-match")).toContainText(/like this: [0-9a-z]{6}…[0-9a-z]{6}/);
  }, [375, 1440], false);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("partial: history before Dec 2022 missing and movements that need review", async ({ page }) => {
  test.setTimeout(300_000);
  await shoot(page, "history", `/scan/${scans.pre2022}/export/koinly`, async (p) => {
    await expect(p.getByText("Files from this scan don't include the missing history.")).toBeVisible();
    await expect(p.getByTestId("koinly-excluded")).toContainText("need review and are not in these files.");
  });
});

test("states: empty, not found, error, loading", async ({ page }) => {
  test.setTimeout(300_000);
  await shoot(page, "empty", `/scan/${scans.stable}/export/koinly`, async (p) => expect(p.getByTestId("koinly-empty")).toBeVisible());
  await shoot(page, "not-found", "/scan/00000000000000000000000000000000/export/koinly", async (p) => expect(p.getByTestId("koinly-not-found")).toBeVisible());
  await page.route("**/exports/koinly-custom-prices", (r) => r.fulfill({ status: 500, body: "{}" }));
  await shoot(page, "error", `/scan/${scans.pump}/export/koinly`, async (p) => expect(p.getByTestId("koinly-error")).toBeVisible({ timeout: 15_000 }));
  await page.unroute("**/exports/koinly-custom-prices");
  await page.route("**/exports/koinly-custom-prices", async (r) => {
    await new Promise((res) => setTimeout(res, 60_000));
    await r.continue().catch(() => undefined);
  });
  await shoot(page, "loading", `/scan/${scans.pump}/export/koinly`, async (p) => expect(p.getByTestId("koinly-loading")).toBeVisible());
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
