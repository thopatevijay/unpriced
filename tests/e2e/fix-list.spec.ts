// M2-07 fix list + receipt drawer, end to end in a real browser, with no keys and no network:
//   - a fresh `unpriced_e2e_fix` database on the local docker Postgres (`make db-up`), migrated;
//   - the recorded M0-03 Helius pages (tests/fixtures/helius) replayed per wallet;
//   - the recorded M2-06 price-scan CoinGecko responses plus the M2-07 FX load (tests/fixtures/coingecko/
//     price-scan-*, fx-scan-3v1tqulu) replayed by path and query;
//   - `next dev` on 3000 + PORT_OFFSET with a SENTINEL CoinGecko key, so every response can be grepped for it.
// Two real public wallets are scanned through POST /api/scans and the Workflow (Local World). Writes the design-
// review evidence: .review/M2-07/<state>-<width>-<theme>.png and axe.json.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { startScanReplayServer } from "../helpers/coingecko-scan-replay";
import { startMultiWalletReplayServer, WALLET_SCRIPTS } from "../helpers/helius-replay";
import { pickCurrency } from "../helpers/currency-picker";

const OFFSET = Number(process.env.PORT_OFFSET ?? 0);
const APP_PORT = Number(process.env.E2E_PORT ?? 3000 + OFFSET);
const BASE_URL = `http://localhost:${APP_PORT}`;
const BASE_DB = process.env.TEST_DATABASE_URL ?? `postgres://postgres:postgres@localhost:${5432 + OFFSET}/unpriced`;
const E2E_DB = "unpriced_e2e_fix";
const OUT = resolve(".review/M2-07");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SENTINEL = `m207-sentinel-${randomBytes(12).toString("hex")}`;
/** The hostile symbol of tests/unit/ledger/symbol.test.ts: a claim URL plus 200 characters. */
const HOSTILE_SYMBOL = `CLAIM https://evil.example/airdrop?x=1 ${"A".repeat(200)}`;
const EVENTS_PATH = /\/api\/scans\/[0-9a-hjkmnp-tv-z]{32}\/events/;
const STATUS_PATH = /\/api\/scans\/[0-9a-hjkmnp-tv-z]{32}$/;

const PUMP = WALLET_SCRIPTS["pumpfun-trader"]!;
const T22 = WALLET_SCRIPTS["token2022-holder"]!;
// M2-07 session 2: a wallet that moves only SOL and USDC ("Nothing to fix"), the large wallet (an inactive_source
// leg) and the pre-2022 wallet (needs_review for three reasons). All real public wallets, all recorded.
const STABLE = WALLET_SCRIPTS["stable-only"]!;
const LARGE = WALLET_SCRIPTS["large-wallet"]!;
const PRE2022 = WALLET_SCRIPTS["pre-dec-2022"]!;
const CG_DIRS = ["price-scan-2gvbc7up", "price-scan-3v1tqulu", "fx-scan-3v1tqulu", "price-scan-7ls3xt1t", "price-scan-3tamjqzh", "price-scan-3mt4sd5t"];

let server: ChildProcess | undefined;
let helius: Awaited<ReturnType<typeof startMultiWalletReplayServer>> | undefined;
let cg: Awaited<ReturnType<typeof startScanReplayServer>> | undefined;
let probe: Pool | undefined;
const serverLog: string[] = [];
const bodies: { url: string; body: string }[] = [];
const axeRuns: Array<{ state: string; width: number; theme: string; violations: unknown[]; passes: number }> = [];
const scans: { pump?: string; t22?: string; stable?: string; large?: string; pre2022?: string } = {};
/** Per tier, one event whose main token movement has that tier: its scan and leg id (pump.fun trader first). */
const legOfTier: Record<string, { scan: string; leg: number }> = {};
const receiptUrl = (tier: string, query = ""): string => `/scan/${legOfTier[tier]!.scan}?${query}receipt=${legOfTier[tier]!.leg}`;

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
    throw new Error(`fix-list e2e needs the local docker Postgres (PORT_OFFSET=${OFFSET} make db-up): ${String(err)}`);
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
  probe = new Pool({ connectionString: dbUrl(E2E_DB), max: 2 });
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
      // A sentinel instead of a key: every response is grepped for it (AC 3). The replay answers by path and query.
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
  await helius?.close();
  await cg?.close();
  await probe?.end();
});

/** Keeps the text of every response the app sends, for the sentinel-key grep. */
test.beforeEach(async ({ page }) => {
  page.on("response", async (res) => {
    if (!res.url().startsWith(BASE_URL)) return;
    const type = res.headers()["content-type"] ?? "";
    if (!/json|html|javascript|text|css/.test(type)) return;
    const body = await res.text().catch(() => "");
    bodies.push({ url: res.url(), body });
  });
});

async function waitForTerminal(page: Page, id: string, timeoutMs = 150_000): Promise<Record<string, unknown>> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; ) {
    const body = (await (await page.request.get(`/api/scans/${id}`)).json()) as Record<string, unknown>;
    if (body.status === "complete" || body.status === "partial" || body.status === "failed") return body;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`scan ${id} did not finish:\n${serverLog.slice(-30).join("")}`);
}

interface ApiEvent {
  tier: string | null;
  primaryLeg: number | null;
  valueFiat: string | null;
  legs: { id: number; n: number; symbol: string | null }[];
}
interface ApiPage {
  events: ApiEvent[];
  nextCursor: string | null;
  summary: { events: number; before: number; after: number; tiers: Record<string, number>; reasons: Record<string, number>; spam: number } | null;
  coverage: { spamExcluded: number | null; legsTotal: number | null } | null;
  receipt: { detail: { trade: { id: string | null } | null } | null; sources: { endpoint: string; params: Record<string, unknown> }[]; links: { kind: string; url: string }[] } | null;
}

async function api(page: Page, path: string): Promise<ApiPage> {
  const res = await page.request.get(path);
  const text = await res.text();
  bodies.push({ url: path, body: text });
  expect(res.status(), `${path}: ${text.slice(0, 200)}`).toBe(200);
  return JSON.parse(text) as ApiPage;
}

const primaryLegId = (e: ApiEvent): number => e.legs.find((l) => l.n === e.primaryLeg)!.id;

test("real scans: five recorded public wallets priced from recorded CoinGecko responses only", async ({ page }) => {
  test.setTimeout(600_000);
  const wallets = [["t22", T22], ["pump", PUMP], ["stable", STABLE], ["large", LARGE], ["pre2022", PRE2022]] as const;
  for (const [key, w] of wallets) {
    const res = await page.request.post("/api/scans", { data: { wallet: w.address } });
    expect(res.status()).toBe(202);
    scans[key] = ((await res.json()) as { id: string }).id;
    // The price-scan recordings hold no M3-01 recording-step responses: its tokens/multi misses, so a wallet with
    // tokens ends `partial` (records list their facts in coverage); the SOL/USDC-only wallet makes no record request.
    expect(["complete", "partial"]).toContain((await waitForTerminal(page, scans[key]!)).status);
  }
  expect(cg?.misses.filter((m) => !m.includes("/tokens/multi/")), "every pricing request answered from a recording").toEqual([]);
  for (const key of ["pump", "large", "pre2022"] as const) {
    const all = await api(page, `/api/scans/${scans[key]}/events?view=fix&limit=500`);
    for (const e of all.events) if (e.tier && legOfTier[e.tier] === undefined) legOfTier[e.tier] = { scan: scans[key]!, leg: primaryLegId(e) };
  }
  // Owner decision 1 (#24) priced the only inactive_source main movement (the 3FGG sale) from its SOL side, so a
  // tier no main movement carries is shown from any leg that has it (the drawer opens any leg by id).
  for (const key of ["pump", "large", "pre2022"] as const) {
    const all = (await api(page, `/api/scans/${scans[key]}/events?view=fix&limit=500`)) as unknown as { events: { legs: { id: number; price: { tier: string } | null }[] }[] };
    for (const l of all.events.flatMap((e) => e.legs)) if (l.price && legOfTier[l.price.tier] === undefined) legOfTier[l.price.tier] = { scan: scans[key]!, leg: l.id };
  }
  // own_fill_candle_ref: no recorded wallet's scan prices a main token movement with it; inactive_source: owner
  // decision 1 (#24) priced its only recorded leg, the 3FGG sale, from the SOL received (BL-01 7470197688).
  expect(Object.keys(legOfTier).sort()).toEqual(expect.arrayContaining(["candle", "implied_fill", "needs_review", "own_fill", "same_block", "stable_reference"]));
  expect(legOfTier.inactive_source, "no recorded leg is valued by inactive_source after owner decision 1").toBeUndefined();
});

test("owner decision #24: USDC is priced from CoinGecko, and a SOL/USDC-only wallet has nothing to fix", async ({ page }) => {
  const pump = await api(page, `/api/scans/${scans.pump}/events?view=fix&limit=500`);
  expect(pump.summary!.reasons.no_market ?? 0).toBe(0);
  const stable = await api(page, `/api/scans/${scans.stable}/events?view=fix`);
  expect(stable.summary).toMatchObject({ before: 0, after: 0 });
  expect(stable.summary!.events).toBeGreaterThan(0);
  await page.goto(`/scan/${scans.stable}`);
  await expect(page.getByTestId("before-after-sentence")).toHaveText("Nothing to fix. Every event in this wallet already has a reliable price.");
  const next = page.getByTestId("before-after").getByTestId("next-steps");
  await expect(next).toContainText("Export for your tax tool");
  await expect(next).not.toContainText("not available yet");
  // Both link in the currency shown (BL-01 7522801164): export (M3-04) and the dead-token list (M3-02, BL-01 7543610484).
  await expect(next.getByRole("link")).toHaveCount(2);
  await expect(next.getByRole("link", { name: "Export for your tax tool" })).toHaveAttribute("href", `/scan/${scans.stable}/export?fiat=usd`);
  await expect(next.getByRole("link", { name: "Tokens that stopped trading" })).toHaveAttribute("href", `/scan/${scans.stable}/dead?fiat=usd`);
  await expect(page.locator("[data-testid=fix-row]:visible [data-testid=tier-badge][data-tier=stable_reference]").first()).toBeVisible();
  // The link works: this wallet has no dead-token records, so the list shows its empty state with a way back.
  await next.getByRole("link", { name: "Tokens that stopped trading" }).click();
  await expect(page).toHaveURL(new RegExp(`/scan/${scans.stable}/dead\\?fiat=usd$`));
  await expect(page.getByRole("heading", { level: 1, name: "Tokens that stopped trading" })).toBeVisible();
  await expect(page.getByTestId("dead-empty")).toContainText("No tokens in this wallet stopped trading.");
});

test("BL-01 7543610484: a fix list with events to fix links to the dead-token list in the chosen currency", async ({ page }) => {
  await page.goto(`/scan/${scans.pump}?fiat=inr`);
  await expect(page.locator("[data-testid=fix-row]:visible").first()).toBeVisible();
  const link = page.getByTestId("next-steps").getByRole("link", { name: "Tokens that stopped trading" });
  await expect(link).toHaveAttribute("href", `/scan/${scans.pump}/dead?fiat=inr`);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/scan/${scans.pump}/dead\\?fiat=inr$`));
  await expect(page.getByTestId("dead-list")).toBeVisible();
});

interface LegFull {
  id: number;
  n: number;
  mint: string;
  role: string;
  usdValue: string | null;
  price: { tier: string } | null;
}
interface EventFull {
  signature: string;
  primaryLeg: number | null;
  tier: string | null;
  valueUsd: string | null;
  legs: LegFull[];
}
interface LegReceiptFull {
  detail: { tier: string; role: string; label?: string | null; implied?: { pricedFirstLeg: number; pricedFirstTier?: string } | null } | null;
}

/** The large wallet's 3FGG1Pug…1ezpeR: 295,544.26 GCgWQ2… sold for 0.017040728 SOL (blocked note on #24). */
const SALE_3FGG = "3FGG1PugXncApqmHwwtrF9S8gcxQCNWFfAAMd1TjixXgepqGdMwK8rnozSuxZQi7qaTq8XRxSiaz8EXsot1ezpeR";
const SOL = "So11111111111111111111111111111111111111112";
/** The 3FGG sale's legs, for the drawer screenshots below. */
const decisionLegs: { token?: number; sol?: number } = {};

async function saleOf3FGG(page: Page): Promise<{ token: LegFull; sol: LegFull }> {
  const all = (await api(page, `/api/scans/${scans.large}/events?view=fix&limit=500`)) as unknown as { events: EventFull[]; nextCursor: string | null };
  let events = all.events;
  for (let cursor = all.nextCursor; cursor; ) {
    const next = (await api(page, `/api/scans/${scans.large}/events?view=fix&limit=500&cursor=${encodeURIComponent(cursor)}`)) as unknown as { events: EventFull[]; nextCursor: string | null };
    events = [...events, ...next.events];
    cursor = next.nextCursor;
  }
  const e = events.find((x) => x.signature === SALE_3FGG)!;
  expect(e, "the 3FGG sale is in the large wallet's fix list").toBeDefined();
  const trades = e.legs.filter((l) => l.role === "trade");
  return { token: trades.find((l) => l.mint !== SOL)!, sol: trades.find((l) => l.mint === SOL)! };
}

test("owner decisions 1 and 2 (#24): the 3FGG sale is never $0; the SOL side keeps its own tier and the token side points to it", async ({ page }) => {
  const { token, sol } = await saleOf3FGG(page);
  decisionLegs.token = token.id;
  decisionLegs.sol = sol.id;
  expect(token.price?.tier).toBe("implied_fill");
  expect(Number(token.usdValue)).toBeGreaterThan(0);
  // Equal exactly in the receipts (integration test); the stored unit price is rounded to 30 significant digits.
  expect(Number(token.usdValue)).toBeCloseTo(Number(sol.usdValue), 12);
  expect(["implied_fill", "inactive_source", "needs_review"]).not.toContain(sol.price?.tier);
  const tokenReceipt = (await api(page, `/api/scans/${scans.large}/events?leg=${token.id}`)) as unknown as { receipt: LegReceiptFull };
  expect(tokenReceipt.receipt.detail).toMatchObject({ tier: "implied_fill", role: "derived", implied: { pricedFirstLeg: sol.n, pricedFirstTier: sol.price!.tier } });
  expect(tokenReceipt.receipt.detail!.label ?? null).toBeNull();

  await page.goto(`/scan/${scans.large}?receipt=${token.id}`);
  const drawer = page.getByRole("dialog", { name: "Receipt" });
  await expect(drawer.getByTestId("receipt-tier")).toHaveAttribute("data-tier", "implied_fill");
  await expect(drawer.getByTestId("priced-first-tier").locator("[data-tier]")).toHaveAttribute("data-tier", sol.price!.tier);
  await expect(drawer.getByTestId("receipt-total")).not.toContainText("$0.00");
  await expect(drawer).not.toContainText("valued at $0");

  await page.goto(`/scan/${scans.large}?receipt=${sol.id}`);
  await expect(drawer.getByTestId("receipt-tier")).toHaveAttribute("data-tier", sol.price!.tier);
  await expect(drawer.getByTestId("priced-first-then")).toContainText("Your exact swap ratio then priced the other side");
});

test("owner decision 3 (#24): each row shows the value of the movement it describes; the sort is stated in words", async ({ page }) => {
  test.setTimeout(150_000);
  const stable = (await api(page, `/api/scans/${scans.stable}/events?view=fix`)) as unknown as { events: EventFull[] };
  const differs = stable.events.filter((e) => {
    const leg = e.legs.find((l) => l.n === e.primaryLeg);
    return e.tier !== "needs_review" && leg?.usdValue && e.valueUsd && leg.usdValue !== e.valueUsd;
  });
  // "Sent 0.0001 USDC" moved SOL too (its fee legs): the event's value at stake is not the row's own value.
  expect(differs.length).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/scan/${scans.stable}`);
  await expect(page.getByTestId("fix-sort")).toHaveText(/^Sorted by event value, largest first/);
  await expect(page.locator("th[aria-sort]")).toHaveCount(0);
  const rows = page.locator("[data-testid=fix-row]:visible");
  await expect(rows.first()).toBeVisible();
  const drawer = page.getByRole("dialog", { name: "Receipt" });
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    const shown = (await row.locator("td").nth(2).textContent())?.trim();
    await row.locator("[data-receipt-leg]").click();
    // The drawer opens the row's main token movement; its value is the row's value.
    await expect(drawer.getByTestId("receipt-total").locator("dd").first()).toHaveText(shown!);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  }
});

test("AC1: every non-spam event is listed with a tier badge; the filter narrows; spam matches pricing_coverage", async ({ page }) => {
  test.setTimeout(120_000);
  const { rows } = await probe!.query<{ n: number; spam: number }>(
    `SELECT count(*) FILTER (WHERE e.kind <> 'spam' AND EXISTS (SELECT 1 FROM legs l WHERE l.event_id = e.id))::int AS n,
            count(*) FILTER (WHERE e.kind = 'spam')::int AS spam
     FROM events e WHERE e.scan_id = $1`,
    [scans.pump],
  );
  const expected = rows[0]!.n;
  await page.goto(`/scan/${scans.pump}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prices for your wallet");
  const visible = page.locator("[data-testid=fix-row]:visible");
  await expect(visible.first()).toBeVisible();
  const more = page.getByRole("button", { name: "Show 50 more" });
  for (let n = 0; (await more.isVisible()) && n < 20; n++) {
    const before = await visible.count();
    await more.click();
    await expect.poll(() => visible.count()).toBeGreaterThan(before);
  }
  await expect(visible).toHaveCount(expected);
  await expect(page.locator("[data-testid=fix-row]:visible [data-testid=tier-badge]")).toHaveCount(expected);
  await expect(page.getByTestId("fix-count")).toHaveText(`${expected} events shown`);
  await expect(page.locator("footer").getByRole("link", { name: "Data by CoinGecko API" })).toBeVisible();

  const first = await api(page, `/api/scans/${scans.pump}/events?view=fix`);
  const ownFill = first.summary!.tiers.own_fill!;
  await page.getByTestId("tier-filter-own_fill").click();
  await expect(page.getByTestId("tier-filter-own_fill")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("fix-count")).toHaveText(`${ownFill} events shown`);
  await expect(visible).toHaveCount(Math.min(50, ownFill));
  expect(ownFill).toBeLessThan(expected);
  const tiers = await page.locator("[data-testid=fix-row]:visible [data-testid=tier-badge]").evaluateAll((els) => els.map((el) => el.getAttribute("data-tier")));
  expect(new Set(tiers)).toEqual(new Set(["own_fill"]));
  await expect(page).toHaveURL(/[?&]tier=own_fill/);

  // Spam: the collapsed count is pricing_coverage.spamExcluded (0 on this recorded wallet, so no spam row).
  expect(first.coverage!.spamExcluded).toBe(rows[0]!.spam);
  expect(first.summary!.spam).toBe(first.coverage!.spamExcluded);
  if (first.coverage!.spamExcluded === 0) await expect(page.getByTestId("spam-section")).toHaveCount(0);
  else await expect(page.getByTestId("spam-count")).toContainText(`${first.coverage!.spamExcluded} spam`);
});

test("AC1: opening an own_fill row shows the matched CoinGecko trade id and the endpoint", async ({ page }) => {
  await page.goto(`/scan/${scans.pump}?tier=own_fill`);
  const button = page.locator("[data-testid=fix-row]:visible").first().locator("[data-receipt-leg]");
  const legId = Number(await button.getAttribute("data-receipt-leg"));
  await button.click();
  const drawer = page.getByRole("dialog", { name: "Receipt" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId("receipt-tier")).toHaveAttribute("data-tier", "own_fill");
  const truth = await api(page, `/api/scans/${scans.pump}/events?leg=${legId}`);
  const tradeId = truth.receipt!.detail!.trade!.id!;
  expect(tradeId).toMatch(/^solana_\d+_[1-9A-HJ-NP-Za-km-z]+_\d+_\d+$/);
  await expect(drawer.getByTestId("receipt-trade-id")).toHaveText(tradeId);
  await expect(drawer.getByTestId("receipt-request").first()).toContainText(/^GET \/onchain\/networks\/solana\/wallets\/.+\/trades\?/);
  await expect(drawer.getByTestId("receipt-request").first()).toHaveAttribute("title", `GET ${truth.receipt!.sources[0]!.endpoint}?${new URLSearchParams(Object.entries(truth.receipt!.sources[0]!.params).map(([k, v]) => [k, String(v)]))}`);
  await expect(drawer.getByTestId("receipt-attribution")).toHaveText("Data by CoinGecko API");
  await expect(drawer.getByTestId("receipt-links").getByRole("link", { name: /Pool on GeckoTerminal/ })).toHaveAttribute("href", /^https:\/\/www\.geckoterminal\.com\/solana\/pools\//);
  await expect(drawer.getByTestId("receipt-links").getByRole("link", { name: /Transaction on Solscan/ })).toHaveAttribute("href", /^https:\/\/solscan\.io\/tx\//);
  await expect(page).toHaveURL(new RegExp(`[?&]receipt=${legId}`));
});

test("AC2: usd → inr → brl changes the values and starts no scan", async ({ page }) => {
  test.setTimeout(150_000);
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/scans") posts += 1;
  });
  await page.goto(`/scan/${scans.pump}`);
  const value = page.locator("[data-testid=fix-row]:visible").first().locator("td").nth(2);
  await expect(value).toHaveText(/^\$/);
  const usd = await value.textContent();
  await pickCurrency(page, "inr");
  await expect(page).toHaveURL(/[?&]fiat=inr/);
  // The INR rates load in the background (from the recorded FX responses); values re-read every 5 s until then.
  await expect(value).toHaveText(/^₹/, { timeout: 90_000 });
  await expect(page.getByTestId("fx-label").first()).toHaveText("FX: hourly, CoinGecko");
  const inr = await value.textContent();
  await pickCurrency(page, "brl");
  await expect(value).toHaveText(/^R\$/, { timeout: 90_000 });
  const brl = await value.textContent();
  expect(new Set([usd, inr, brl]).size).toBe(3);
  expect(posts, "switching currency never posts a scan").toBe(0);
});

test("AC7: the drawer by keyboard: open, Tab stays inside, Escape closes, focus returns; Back closes; shared links", async ({ page }) => {
  await page.goto(`/scan/${scans.pump}`);
  const button = page.locator("[data-testid=fix-row]:visible").first().locator("[data-receipt-leg]");
  const legId = await button.getAttribute("data-receipt-leg");
  await button.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Receipt" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Receipt", level: 2 })).toBeFocused();
  await expect(drawer.getByTestId("receipt-total")).toBeVisible();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[role=dialog]"))), `Tab ${i + 1} stays in the dialog`).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[role=dialog]")))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(page.locator(`[data-receipt-leg="${legId}"]:visible`)).toBeFocused();
  await expect(page).not.toHaveURL(/receipt=/);

  await button.click();
  await expect(drawer).toBeVisible();
  await page.goBack();
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/scan/${scans.pump}$`));

  await page.goto(`/scan/${scans.pump}?receipt=${legId}`);
  await expect(drawer.getByTestId("receipt-total")).toBeVisible();
  await drawer.getByRole("button", { name: "Close receipt" }).click();
  await expect(drawer).toHaveCount(0);
  await page.goto(`/scan/${scans.pump}?receipt=999999999`);
  await expect(page.getByTestId("receipt-not-found")).toHaveText(/This receipt doesn't exist in this scan\./);
});

test("AC5: a symbol with a URL and 200 characters renders sanitised, as text only", async ({ page }) => {
  await page.route(EVENTS_PATH, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("view") !== "fix" || url.searchParams.has("cursor")) return route.continue();
    const res = await route.fetch();
    const body = (await res.json()) as ApiPage;
    const e = body.events[0]!;
    for (const l of e.legs) if (l.n === e.primaryLeg) l.symbol = HOSTILE_SYMBOL;
    await route.fulfill({ response: res, json: body });
  });
  await page.goto(`/scan/${scans.pump}`);
  const row = page.locator("[data-testid=fix-row]:visible").first();
  await expect(row.locator("td").first()).toContainText("CLAIM AAAAA…");
  await expect(row.locator("td").first().locator("a")).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toMatch(/evil\.example|https?:\/\/evil|A{20}/);
});

test("AC3: no page, API response or receipt contains the API key (sentinel)", async ({ page }) => {
  for (const { scan, leg } of Object.values(legOfTier)) await api(page, `/api/scans/${scan}/events?leg=${leg}&fiat=inr`);
  await page.goto(receiptUrl("own_fill"));
  await expect(page.getByTestId("receipt-total")).toBeVisible();
  bodies.push({ url: "page html", body: await page.content() });
  expect(bodies.length).toBeGreaterThan(50);
  const leaks = bodies.filter((b) => b.body.includes(SENTINEL)).map((b) => b.url);
  expect(leaks).toEqual([]);
  expect(serverLog.join("").includes(SENTINEL), "the server log never prints the key").toBe(false);
});

// ---- Design-review evidence: every state at 375 / 768 / 1440, light and dark, with axe ----

const hang = () => new Promise<void>(() => undefined);

async function serveStatus(page: Page, over: Record<string, unknown>): Promise<void> {
  const real = (await (await page.request.get(`/api/scans/${scans.pump}`)).json()) as Record<string, unknown>;
  await page.route(STATUS_PATH, (route) =>
    route.request().method() === "GET" ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...real, ...over }) }) : route.continue(),
  );
}

const onLeg = (handler: (route: Route) => Promise<void>) => (page: Page) =>
  page.route(EVENTS_PATH, (route) => (new URL(route.request().url()).searchParams.has("leg") ? handler(route) : route.continue()));
const onList = (handler: (route: Route) => Promise<void>) => (page: Page) =>
  page.route(EVENTS_PATH, (route) => (new URL(route.request().url()).searchParams.get("view") === "fix" ? handler(route) : route.continue()));
const fail = (route: Route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "internal", message: "x" }) });
const rowsShown = (p: Page) => expect(p.locator("[data-testid=fix-row]:visible").first()).toBeVisible();
const drawerLoaded = (p: Page) => expect(p.locator("[data-testid=receipt-total], [data-testid=receipt-needs-review]").first()).toBeVisible();

interface Shot {
  state: string;
  url: () => string;
  setup?: (page: Page) => Promise<unknown>;
  /** Runs after the page loaded, before `ready` (e.g. switch currency, copy the link). */
  act?: (page: Page) => Promise<void>;
  ready: (page: Page) => Promise<void>;
}

const SHOTS: Shot[] = [
  { state: "fix-loading", url: () => `/scan/${scans.pump}`, setup: onList(() => hang()), ready: (p) => expect(p.getByTestId("fix-loading")).toBeVisible() },
  { state: "fix-error", url: () => `/scan/${scans.pump}`, setup: onList(fail), ready: (p) => expect(p.getByTestId("fix-error")).toBeVisible({ timeout: 30_000 }) },
  { state: "fix-partial-coverage", url: () => `/scan/${scans.pre2022}`, ready: rowsShown },
  { state: "fix-all-priced", url: () => `/scan/${scans.pump}`, ready: rowsShown },
  { state: "fix-empty-nothing-to-fix", url: () => `/scan/${scans.stable}`, ready: (p) => expect(p.getByTestId("next-steps").first()).toBeVisible() },
  // Where "Tokens that stopped trading" leads for a scan with no dead-token records (BL-01 7543610484).
  { state: "dead-empty-from-next-steps", url: () => `/scan/${scans.stable}/dead?fiat=usd`, ready: (p) => expect(p.getByTestId("dead-empty")).toBeVisible() },
  { state: "fix-needs-review-grouped", url: () => `/scan/${scans.pre2022}?tier=needs_review`, ready: (p) => expect(p.locator("[data-testid^=reason-group-]").first()).toBeVisible() },
  { state: "fix-currency-inr", url: () => `/scan/${scans.pump}?fiat=inr`, ready: (p) => expect(p.locator("[data-testid=fix-row]:visible").first()).toContainText("₹") },
  { state: "scan-waiting-for-data", url: () => `/scan/${scans.pump}`, setup: (p) => serveStatus(p, { status: "waiting_for_data" }), ready: (p) => expect(p.getByTestId("scan-waiting")).toBeVisible() },
  ...["own_fill", "own_fill_candle_ref", "implied_fill", "stable_reference", "same_block", "candle", "inactive_source", "needs_review"].map((tier) => ({
    state: `drawer-${tier.replace(/_/g, "-")}`,
    url: () => receiptUrl(tier),
    // A tier no leg of the recorded scans carries has no real receipt to show (BL-01 7470197688).
    setup: async () => test.skip(legOfTier[tier] === undefined, `no leg of the recorded scans is priced by ${tier}`),
    ready: drawerLoaded,
  })),
  { state: "drawer-loading", url: () => receiptUrl("own_fill"), setup: onLeg(() => hang()), ready: (p) => expect(p.getByRole("dialog").getByText("Loading…").first()).toBeVisible() },
  { state: "drawer-error", url: () => receiptUrl("own_fill"), setup: onLeg(fail), ready: (p) => expect(p.getByTestId("receipt-error")).toBeVisible({ timeout: 30_000 }) },
  { state: "fix-filter-empty", url: () => `/scan/${scans.pump}?tier=inactive_source`, ready: (p) => expect(p.getByTestId("fix-empty-filter")).toBeVisible() },
  // EUR has no recorded FX responses: the background load finds nothing, so values stay in USD and say so.
  { state: "fix-fx-missing", url: () => `/scan/${scans.pump}?fiat=eur`, ready: (p) => expect(p.getByTestId("fx-missing")).toBeVisible({ timeout: 30_000 }) },
  {
    state: "fix-currency-updating",
    url: () => `/scan/${scans.pump}`,
    act: async (p) => {
      await rowsShown(p);
      await p.route(EVENTS_PATH, (route) => (new URL(route.request().url()).searchParams.get("fiat") === "brl" ? hang() : route.continue()));
      await pickCurrency(p, "brl");
    },
    ready: (p) => expect(p.getByTestId("currency-status")).toHaveText("Updating values to BRL…"),
  },
  {
    state: "drawer-link-copied",
    url: () => receiptUrl("own_fill"),
    setup: (p) => p.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE_URL }),
    act: async (p) => {
      await drawerLoaded(p);
      await p.getByRole("button", { name: "Copy link" }).click();
    },
    ready: (p) => expect(p.getByRole("dialog").getByText("Link copied")).toBeVisible(),
  },
  { state: "drawer-own-fill-inr", url: () => receiptUrl("own_fill", "fiat=inr&"), ready: (p) => expect(p.getByTestId("receipt-total")).toContainText("₹") },
  { state: "drawer-fx-missing", url: () => receiptUrl("own_fill", "fiat=eur&"), ready: (p) => expect(p.getByTestId("receipt-total")).toContainText("No EUR rate for this hour") },
  // Owner decisions 1 and 2 (#24): the 3FGG token side derived from the SOL it received, and the SOL side priced first.
  { state: "drawer-implied-from-priced-side", url: () => `/scan/${scans.large}?receipt=${decisionLegs.token}`, ready: drawerLoaded },
  { state: "drawer-priced-first", url: () => `/scan/${scans.large}?receipt=${decisionLegs.sol}`, ready: drawerLoaded },
  { state: "drawer-not-found", url: () => `/scan/${scans.pump}?receipt=999999999`, ready: (p) => expect(p.getByTestId("receipt-not-found")).toBeVisible() },
];

for (const shot of SHOTS) {
  test(`screens: ${shot.state} at 375/768/1440, light and dark, axe clean`, async ({ page }) => {
    test.setTimeout(180_000);
    // The currency picker remembers a choice in local storage (M3-06): each shot starts from none.
    await page.addInitScript(() => (sessionStorage.clear(), localStorage.clear()));
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.setViewportSize({ width, height: 900 });
        await shot.setup?.(page);
        await page.goto(shot.url());
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await shot.act?.(page);
        await shot.ready(page);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${shot.state} ${width} has no horizontal overflow`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: resolve(OUT, `${shot.state}-${width}-${theme}.png`), fullPage: !shot.state.startsWith("drawer") });
        // The drawer scrolls inside a fixed sheet: a tall viewport shows every row of the receipt at once.
        if (shot.state.startsWith("drawer-") && !["drawer-loading", "drawer-error", "drawer-not-found"].includes(shot.state)) {
          await page.setViewportSize({ width, height: 2600 });
          await page.screenshot({ path: resolve(OUT, `${shot.state}-${width}-${theme}-full.png`) });
          await page.setViewportSize({ width, height: 900 });
        }
        const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        axeRuns.push({ state: shot.state, width, theme, violations: result.violations, passes: result.passes.length });
        const blocking = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        expect(blocking.map((v) => `${shot.state} ${width} ${theme} ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
      }
    }
  });
}
