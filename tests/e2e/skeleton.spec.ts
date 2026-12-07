// M1-05 walking skeleton, end to end in a real browser: start page → POST /api/scans → Workflow (Local World)
// → Helius adapter → Postgres → scan page polling → raw event list.
// The stack is started here, so the file runs with no Playwright config and no keys:
//   - a fresh `unpriced_e2e` database on the local docker Postgres (`make db-up`), migrated;
//   - one local server replaying the recorded M0-03 Helius responses (tests/fixtures/helius) per wallet;
//   - `next dev` on 3000 + PORT_OFFSET with SOLANA_RPC_URL pointed at the replay and every key blank.
// Also writes the design-review evidence: .review/M1-05/<state>-<width>-<theme>.png and axe.json.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { recordedTransactions, startMultiWalletReplayServer, WALLET_SCRIPTS } from "../helpers/helius-replay";

const OFFSET = Number(process.env.PORT_OFFSET ?? 0);
const APP_PORT = Number(process.env.E2E_PORT ?? 3000 + OFFSET);
const BASE_URL = `http://localhost:${APP_PORT}`;
const BASE_DB = process.env.TEST_DATABASE_URL ?? `postgres://postgres:postgres@localhost:${5432 + OFFSET}/unpriced`;
const E2E_DB = "unpriced_e2e";
/** Each replayed Helius answer is held back this long, so 2 s polling sees the read advance. */
const REPLAY_DELAY_MS = 1500;
const OUT = resolve(".review/M1-05");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SCAN_URL = /\/scan\/[0-9a-hjkmnp-tv-z]{32}$/;
const STATUS_PATH = /\/api\/scans\/[0-9a-hjkmnp-tv-z]{32}$/;

const PUMP = WALLET_SCRIPTS["pumpfun-trader"]!;
const PRE2022 = WALLET_SCRIPTS["pre-dec-2022"]!;

let server: ChildProcess | undefined;
let replay: Awaited<ReturnType<typeof startMultiWalletReplayServer>> | undefined;
const serverLog: string[] = [];
const axeRuns: Array<{ state: string; width: number; theme: string; violations: unknown[]; passes: number }> = [];
/** Real scans created by the tests (filled by the first test). */
const scans: { pump?: string; pre2022?: string } = {};

test.describe.configure({ mode: "serial" });
test.use({ baseURL: BASE_URL });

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
    throw new Error(`skeleton e2e needs the local docker Postgres (PORT_OFFSET=${OFFSET} make db-up): ${String(err)}`);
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
  mkdirSync(OUT, { recursive: true });
  await resetDatabase();
  replay = await startMultiWalletReplayServer(REPLAY_DELAY_MS);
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
      SOLANA_RPC_URL: replay.url,
      // No keys: blank values beat .env (Next keeps an empty process value).
      HELIUS_API_KEY: "",
      COINGECKO_API_KEY: "",
      COINGECKO_BASE_URL: "",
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
  // First compile of each route, so the tests' timings measure the app, not the bundler.
  for (const path of ["/", "/scan/00000000000000000000000000000000"]) await fetch(`${BASE_URL}${path}`);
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
  await replay?.close();
});

/** Counts GET /api/scans/:id requests (status polls only, not the events list). */
function countStatusPolls(page: Page): { n: number } {
  const counter = { n: 0 };
  page.on("request", (r) => {
    if (r.method() === "GET" && STATUS_PATH.test(new URL(r.url()).pathname)) counter.n += 1;
  });
  return counter;
}

async function waitForTerminal(page: Page, id: string, timeoutMs = 90_000): Promise<Record<string, unknown>> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; ) {
    const body = (await (await page.request.get(`/api/scans/${id}`)).json()) as Record<string, unknown>;
    if (body.status === "complete" || body.status === "partial" || body.status === "failed") return body;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`scan ${id} did not finish`);
}

test("AC1: paste a fixture wallet → counters advance → terminal → every recorded transaction is listed", async ({ page }) => {
  test.setTimeout(120_000);
  const expected = recordedTransactions(PUMP.script).length;
  const seen: Array<{ status: string; txRead: number }> = [];
  page.on("response", async (res) => {
    if (res.request().method() !== "GET" || !STATUS_PATH.test(new URL(res.url()).pathname) || !res.ok()) return;
    const body = (await res.json().catch(() => null)) as { status: string; counters: { txRead: number } } | null;
    if (body) seen.push({ status: body.status, txRead: body.counters.txRead });
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prices for the Solana trades your tax tool can't price");
  await page.getByLabel("Wallet address").fill(`  ${PUMP.address} `);
  await page.getByRole("button", { name: "Scan wallet" }).click();
  await page.waitForURL(SCAN_URL);
  scans.pump = new URL(page.url()).pathname.split("/").pop();

  // Terminal: since M2-07 the progress panel gives way to the fix list (BL-01 7470197969).
  await expect(page.getByTestId("fix-count")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("scan-state")).toHaveCount(0);
  // Counters advanced: polls saw a running scan with fewer transactions read than at the end.
  const reads = seen.map((s) => s.txRead);
  expect(seen.some((s) => s.status !== "complete" && s.txRead < expected), JSON.stringify(seen)).toBe(true);
  expect(reads, "txRead never goes back").toEqual([...reads].sort((a, b) => a - b));
  expect(seen.at(-1)).toEqual({ status: "complete", txRead: expected });
  await expect(page.getByTestId("coverage-complete")).toBeVisible();

  // Every recorded transaction is listed: the fix view ("All") holds one event per recorded transaction.
  const signatures = new Set<string>();
  let events = 0;
  for (let cursor: string | null = "", pages = 0; cursor !== null && pages < 20; pages++) {
    const res = await page.request.get(`/api/scans/${scans.pump}/events?view=fix&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    const body = (await res.json()) as { events: { signature: string }[]; nextCursor: string | null };
    for (const e of body.events) signatures.add(e.signature);
    events += body.events.length;
    cursor = body.nextCursor;
  }
  const recorded = new Set(recordedTransactions(PUMP.script).map((t) => (t as { transaction: { signatures: string[] } }).transaction.signatures[0]!));
  expect([...signatures].sort()).toEqual([...recorded].sort());
  expect(events).toBe(expected);

  // The list pages by "Show 50 more" until it holds exactly those events.
  await expect(page.getByTestId("fix-count")).toHaveText(`${expected} events shown`);
  const rows = page.locator("[data-testid=fix-row]:visible");
  await expect(rows).toHaveCount(Math.min(50, expected));
  const more = page.getByRole("button", { name: "Show 50 more" });
  for (let pages = 1; (await more.isVisible()) && pages < 10; pages++) {
    const before = await rows.count();
    await more.click();
    await expect.poll(() => rows.count()).toBeGreaterThan(before);
    await expect(page.getByRole("button", { name: "Loading 50 more…" })).toHaveCount(0);
  }
  await expect(rows).toHaveCount(expected);
  expect(replay?.calls.filter((c) => c.address === PUMP.address).length, "Helius calls went to the replay").toBeGreaterThan(0);
  await rows.first().getByRole("button", { name: /^(Details|Receipt)/ }).click();
  await expect(page.getByRole("dialog", { name: "Receipt" }).getByTestId("receipt-links").getByRole("link", { name: /Transaction on Solscan/ })).toHaveAttribute("href", /^https:\/\/solscan\.io\/tx\//);
});

test("AC3: polling stops once the scan is terminal", async ({ page }) => {
  expect(scans.pump).toBeDefined();
  const polls = countStatusPolls(page);
  await page.goto(`/scan/${scans.pump}`);
  await expect(page.getByTestId("fix-count")).toBeVisible();
  const afterLoad = polls.n;
  await page.waitForTimeout(7000);
  expect(afterLoad).toBe(1);
  expect(polls.n, "no poll after a terminal status").toBe(afterLoad);
});

/** Serves `body` for GET /api/scans/:id; everything else goes to the real API. */
async function serveStatus(page: Page, body: Record<string, unknown> | ((route: Route) => Promise<void>)): Promise<void> {
  await page.route(STATUS_PATH, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    if (typeof body === "function") return body(route);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

async function realStatus(page: Page, id: string): Promise<Record<string, unknown>> {
  return (await (await page.request.get(`/api/scans/${id}`)).json()) as Record<string, unknown>;
}

test("AC3: polling pauses while the tab is hidden and resumes when it is shown", async ({ page }) => {
  test.setTimeout(60_000);
  const real = await realStatus(page, scans.pump!);
  // A scan that stays in `reading` (only the status field is changed from the real response).
  await serveStatus(page, { ...real, status: "reading", historyCoverage: null, historyCoverageReason: null });
  const polls = countStatusPolls(page);
  await page.goto(`/scan/${scans.pump}`);
  await expect(page.getByTestId("scan-state")).toContainText("Reading transactions");
  await page.waitForTimeout(5000);
  expect(polls.n, "polls every 2 s while visible").toBeGreaterThanOrEqual(3);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByTestId("scan-hidden")).toHaveText("Paused while this tab is hidden");
  await page.waitForTimeout(500);
  const hiddenAt = polls.n;
  await page.waitForTimeout(7000);
  expect(polls.n, "no poll while hidden").toBe(hiddenAt);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => polls.n, { timeout: 5000 }).toBeGreaterThan(hiddenAt);
});

const API_ERRORS = [
  { status: 429, code: "rate_limited", retryAfter: "1800", testId: "start-error-rate_limited", title: "Too many scans from this network", body: /Try again at \d\d:\d\d \S+ \(30 min\)\./ },
  { status: 503, code: "daily_cap", retryAfter: "3600", testId: "start-error-daily_cap", title: "Today's scans are used up", body: /Try again after \d\d:\d\d UTC\./ },
  { status: 403, code: "bot", retryAfter: null, testId: "start-error-bot_check", title: "The bot check didn't pass", body: /Reload the page and try again/ },
] as const;

for (const e of API_ERRORS) {
  test(`AC2: ${e.status} ${e.code} renders its designed error state`, async ({ page }) => {
    await page.route("**/api/scans", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: e.status,
            contentType: "application/json",
            headers: e.retryAfter ? { "retry-after": e.retryAfter } : {},
            body: JSON.stringify({ code: e.code, message: "intercepted" }),
          })
        : route.continue(),
    );
    await page.goto("/");
    await page.getByLabel("Wallet address").fill(PUMP.address);
    await page.getByRole("button", { name: "Scan wallet" }).click();
    const banner = page.getByTestId(e.testId);
    await expect(banner).toHaveAttribute("role", "alert");
    await expect(banner.getByRole("heading")).toHaveText(e.title);
    await expect(banner.getByRole("heading")).toBeFocused();
    await expect(banner).toContainText(e.body);
    await expect(page.getByLabel("Wallet address")).toHaveValue(PUMP.address);
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });
}

test("AC2: an invalid address is caught in the browser, inline, and never posted", async ({ page }) => {
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/scans") posts += 1;
  });
  await page.goto("/");
  const field = page.getByLabel("Wallet address");
  await field.fill("0xNotASolanaAddress");
  await page.getByRole("button", { name: "Scan wallet" }).click();
  await expect(page.getByTestId("wallet-error")).toHaveText('This isn\'t a Solana address. It contains "0", which Solana addresses never use.');
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toBeFocused();
  await field.fill(PUMP.address.slice(0, 20));
  await field.press("Enter");
  await expect(page.getByTestId("wallet-error")).toHaveText("This isn't a Solana address. Check for a missing or extra character.");
  expect(posts).toBe(0);
});

test("AC2: the server's invalid_wallet answer shows the same inline error", async ({ page }) => {
  await page.route("**/api/scans", (route) =>
    route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "invalid_wallet", message: "intercepted" }) }),
  );
  await page.goto("/");
  await page.getByLabel("Wallet address").fill(PUMP.address);
  await page.getByRole("button", { name: "Scan wallet" }).click();
  await expect(page.getByTestId("wallet-error")).toHaveText("This isn't a Solana address. Check for a missing or extra character.");
});

// ---- Design-review evidence: every state at 375 / 768 / 1440, light and dark, with axe ----

interface Shot {
  state: string;
  /** The shot shows the event list still loading (skip the wait for it). */
  eventsLoading?: boolean;
  url: () => string;
  setup?: (page: Page) => Promise<unknown>;
  act?: (page: Page) => Promise<void>;
  ready: (page: Page) => Promise<void>;
}

const hang = () => new Promise<void>(() => undefined);

async function statusVariant(page: Page, over: Record<string, unknown>): Promise<void> {
  const real = await realStatus(page, scans.pump!);
  await serveStatus(page, { ...real, ...over, counters: { ...(real.counters as object), ...((over.counters as object | undefined) ?? {}) } });
}

async function serveEvents(page: Page, handler: (route: Route) => Promise<void>): Promise<void> {
  await page.route(/\/api\/scans\/[0-9a-hjkmnp-tv-z]{32}\/events/, handler);
}
// An empty events page in the M2-07 response shape (eventsResponseSchema). The older two-field body fails the
// client's parse, so the list stayed "Loading events…" while the query retried.
const EMPTY_EVENTS = { events: [], nextCursor: null, fiat: "usd", fxLabel: "FX: hourly, CoinGecko", fxStatus: "ready", summary: null, coverage: null, receipt: null };
const noEvents = (route: Route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(EMPTY_EVENTS) });
const startError = (status: number, code: string, retryAfter?: string) => (p: Page) =>
  p.route("**/api/scans", (r) =>
    r.fulfill({ status, contentType: "application/json", headers: retryAfter ? { "retry-after": retryAfter } : {}, body: JSON.stringify({ code, message: "x" }) }),
  );
const submitPump = async (p: Page) => {
  await p.getByLabel("Wallet address").fill(PUMP.address);
  await p.getByRole("button", { name: "Scan wallet" }).click();
};
const READING = { status: "reading", historyCoverage: null, historyCoverageReason: null, counters: { txRead: 50 } };

const SHOTS: Shot[] = [
  { state: "start-empty", url: () => "/", ready: (p) => expect(p.getByRole("button", { name: "Scan wallet" })).toBeVisible() },
  {
    state: "start-loading",
    url: () => "/",
    setup: (p) => p.route("**/api/scans", () => hang()),
    act: async (p) => {
      await p.getByLabel("Wallet address").fill(PUMP.address);
      await p.getByRole("button", { name: "Scan wallet" }).click();
    },
    ready: (p) => expect(p.getByRole("button", { name: "Starting scan…" })).toBeVisible(),
  },
  {
    state: "start-error",
    url: () => "/",
    setup: (p) =>
      p.route("**/api/scans", (r) =>
        r.fulfill({ status: 429, contentType: "application/json", headers: { "retry-after": "1800" }, body: JSON.stringify({ code: "rate_limited", message: "x" }) }),
      ),
    act: async (p) => {
      await p.getByLabel("Wallet address").fill(PUMP.address);
      await p.getByRole("button", { name: "Scan wallet" }).click();
    },
    ready: (p) => expect(p.getByTestId("start-error-rate_limited")).toBeVisible(),
  },
  { state: "start-error-daily-cap", url: () => "/", setup: startError(503, "daily_cap", "3600"), act: submitPump, ready: (p) => expect(p.getByTestId("start-error-daily_cap")).toBeVisible() },
  { state: "start-error-bot", url: () => "/", setup: startError(403, "bot"), act: submitPump, ready: (p) => expect(p.getByTestId("start-error-bot_check")).toBeVisible() },
  {
    state: "start-error-offline",
    url: () => "/",
    setup: (p) => p.route("**/api/scans", (r) => r.abort("internetdisconnected")),
    act: submitPump,
    ready: (p) => expect(p.getByTestId("start-error-offline")).toBeVisible(),
  },
  {
    state: "start-offline",
    url: () => "/",
    act: async (p) => {
      await p.getByLabel("Wallet address").fill(PUMP.address);
      await p.context().setOffline(true);
    },
    ready: (p) => expect(p.getByText("You're offline. Connect to scan.")).toBeVisible(),
  },
  {
    state: "start-invalid",
    url: () => "/",
    act: async (p) => {
      await p.getByLabel("Wallet address").fill("0xNotASolanaAddress");
      await p.getByRole("button", { name: "Scan wallet" }).click();
    },
    ready: (p) => expect(p.getByTestId("wallet-error")).toBeVisible(),
  },
  { state: "scan-loading", url: () => `/scan/${scans.pump}`, setup: (p) => serveStatus(p, () => hang()), ready: (p) => expect(p.getByTestId("scan-loading")).toBeVisible() },
  {
    state: "scan-queued",
    url: () => `/scan/${scans.pump}`,
    setup: async (p) => {
      await serveEvents(p, noEvents);
      await statusVariant(p, { status: "queued", historyCoverage: null, historyCoverageReason: null, counters: { txRead: 0, txTotal: 0, stepCount: 0 } });
    },
    ready: (p) => expect(p.getByTestId("scan-state")).toContainText("Waiting to start"),
  },
  {
    state: "scan-progress",
    url: () => `/scan/${scans.pump}`,
    setup: (p) => statusVariant(p, { status: "reading", historyCoverage: null, historyCoverageReason: null, counters: { txRead: 50 } }),
    ready: (p) => expect(p.getByTestId("tx-counter")).toContainText("50 of"),
  },
  {
    state: "scan-waiting",
    url: () => `/scan/${scans.pump}`,
    setup: (p) => statusVariant(p, { status: "waiting_for_data", historyCoverage: null, historyCoverageReason: null, counters: { txRead: 50 } }),
    ready: (p) => expect(p.getByTestId("scan-waiting")).toBeVisible(),
  },
  {
    state: "scan-failed",
    url: () => `/scan/${scans.pump}`,
    setup: (p) => statusVariant(p, { status: "failed", errorCode: "step_failed", historyCoverage: null, historyCoverageReason: null, counters: { txRead: 50 } }),
    ready: (p) => expect(p.getByTestId("scan-failed")).toBeVisible(),
  },
  {
    state: "scan-unreachable",
    url: () => `/scan/${scans.pump}`,
    setup: async (p) => {
      const real = await realStatus(p, scans.pump!);
      let n = 0;
      await serveStatus(p, async (route) => {
        n += 1;
        if (n === 1) await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...real, status: "reading", historyCoverage: null }) });
        else await route.abort("connectionrefused");
      });
    },
    ready: (p) => expect(p.getByTestId("scan-unreachable")).toBeVisible({ timeout: 10_000 }),
  },
  {
    state: "scan-hidden",
    url: () => `/scan/${scans.pump}`,
    setup: (p) => statusVariant(p, READING),
    act: async (p) => {
      await expect(p.getByTestId("tx-counter")).toContainText("50 of");
      await p.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    },
    ready: (p) => expect(p.getByTestId("scan-hidden")).toBeVisible(),
  },
  {
    state: "scan-offline",
    url: () => `/scan/${scans.pump}`,
    setup: (p) => statusVariant(p, READING),
    act: async (p) => {
      await expect(p.getByTestId("tx-counter")).toContainText("50 of");
      await p.context().setOffline(true);
    },
    ready: (p) => expect(p.getByTestId("scan-offline")).toBeVisible(),
  },
  {
    state: "scan-events-loading",
    eventsLoading: true,
    url: () => `/scan/${scans.pump}`,
    setup: async (p) => {
      await serveEvents(p, () => hang());
      await statusVariant(p, READING);
    },
    ready: (p) => expect(p.getByText("Loading events…")).toBeVisible(),
  },
  {
    state: "scan-events-empty",
    url: () => `/scan/${scans.pump}`,
    setup: async (p) => {
      await serveEvents(p, noEvents);
      await statusVariant(p, { ...READING, counters: { txRead: 0 } });
    },
    ready: (p) => expect(p.getByTestId("events-empty")).toBeVisible(),
  },
  {
    state: "scan-events-error",
    url: () => `/scan/${scans.pump}`,
    setup: async (p) => {
      await serveEvents(p, (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "internal", message: "x" }) }));
      await statusVariant(p, READING);
    },
    ready: (p) => expect(p.getByText("The event list couldn't load. Retrying.")).toBeVisible({ timeout: 20_000 }),
  },
  { state: "scan-complete", url: () => `/scan/${scans.pump}`, ready: (p) => expect(p.getByTestId("fix-count")).toBeVisible() },
  { state: "scan-coverage-pre2022", url: () => `/scan/${scans.pre2022}`, ready: (p) => expect(p.getByTestId("coverage-pre_2022_gap")).toBeVisible() },
  {
    state: "scan-truncated",
    url: () => `/scan/${scans.pump}`,
    setup: (p) => statusVariant(p, { historyCoverage: "truncated", historyCoverageReason: "tx_cap" }),
    ready: (p) => expect(p.getByTestId("coverage-truncated")).toContainText("back to"),
  },
  {
    state: "scan-empty",
    url: () => `/scan/${scans.pump}`,
    setup: (p) => statusVariant(p, { counters: { txRead: 0, txTotal: 0 } }),
    ready: (p) => expect(p.getByTestId("scan-empty")).toBeVisible(),
  },
  { state: "scan-not-found", url: () => "/scan/00000000000000000000000000000000", ready: (p) => expect(p.getByTestId("scan-not-found")).toBeVisible() },
];

test("real pre-December-2022 scan for the coverage banner", async ({ page }) => {
  test.setTimeout(120_000);
  const res = await page.request.post("/api/scans", { data: { wallet: PRE2022.address } });
  expect(res.status()).toBe(202);
  scans.pre2022 = ((await res.json()) as { id: string }).id;
  const done = await waitForTerminal(page, scans.pre2022);
  expect(done).toMatchObject({ status: "complete", historyCoverage: "pre_2022_gap" });
});

for (const shot of SHOTS) {
  test(`screens: ${shot.state} at 375/768/1440, light and dark, axe clean`, async ({ page }) => {
    test.setTimeout(120_000);
    // Each shot is a first view (the coverage banner collapses on later views of the same scan).
    await page.addInitScript(() => sessionStorage.clear());
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.context().setOffline(false);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.setViewportSize({ width, height: 900 });
        await shot.setup?.(page);
        await page.goto(shot.url());
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await shot.act?.(page);
        await shot.ready(page);
        if (!shot.eventsLoading) await expect(page.getByText("Loading events…")).toHaveCount(0);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${shot.state} ${width} has no horizontal overflow`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: resolve(OUT, `${shot.state}-${width}-${theme}.png`), fullPage: true });
        // The 375 full-page shots get very tall; a first-screen crop keeps small text judgeable.
        if (width === 375 && shot.state.startsWith("scan-")) {
          await page.setViewportSize({ width, height: 667 });
          await page.screenshot({ path: resolve(OUT, `${shot.state}-375x667-${theme}.png`) });
          await page.setViewportSize({ width, height: 900 });
        }
        const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        axeRuns.push({ state: shot.state, width, theme, violations: result.violations, passes: result.passes.length });
        const blocking = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        expect(blocking.map((v) => `${shot.state} ${width} ${theme} ${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
      }
    }
  });
}
