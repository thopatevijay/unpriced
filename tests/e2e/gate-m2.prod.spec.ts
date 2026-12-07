// M2-GATE: storyboard scenes 3–4 against PRODUCTION (PROJECT.md §2). Tagged @prod: the normal suite runs
// `playwright test --grep-invert @prod`, and without PROD_URL every test here is skipped.
//
//   PROD_URL=https://… DEMO_WALLET=<address> [GATE_SCAN_ID=<id>] \
//     pnpm exec playwright test tests/e2e/gate-m2.prod.spec.ts --trace on --output "$TMPDIR/m2-gate" --reporter=line
//
// GATE_SCAN_ID: production runs Vercel BotID, which blocks automated POST /api/scans (BL-01 7442929943). An
// automated run that pastes the wallet gets a 403. Instead, a person starts the scan in a real browser and
// passes its id here. The spec then opens /scan/<id> and checks that scan (live data, nothing replayed). Without
// GATE_SCAN_ID the spec pastes DEMO_WALLET in the UI itself, which works only where BotID lets it through.
//
// Writes screenshots, gate-m2.json (scan, counters, wall time, tier mix, link statuses) and the request log
// into the test output dir. CoinGecko and Solscan answer non-browser clients with a Cloudflare 403 challenge
// (docs/evidence/m2-gate/links.md): their link status is recorded, and a 403 must carry `cf-mitigated`.
import { writeFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { pickCurrency } from "../helpers/currency-picker";

const PROD_URL = process.env.PROD_URL?.replace(/\/$/, "");
const DEMO_WALLET = process.env.DEMO_WALLET?.trim();
const GATE_SCAN_ID = process.env.GATE_SCAN_ID?.trim();
const SOL = "So11111111111111111111111111111111111111112";
const ID = /^[0-9a-hjkmnp-tv-z]{32}$/;
/** Text that would mean a key leaked into a response (the env values are checked too, when set). */
// Built from parts, as in tests/fixtures/coingecko/fixtures.test.ts, so this file and the evidence never spell a
// key header out (that test greps docs/evidence for the literal names).
const HEADER = ["x", "cg", "pro", "api", "key"];
const KEY_PATTERNS = [
  new RegExp(HEADER.join("-"), "i"),
  new RegExp(HEADER.join("_"), "i"),
  /\bCG-[A-Za-z0-9]{20,}/,
  new RegExp(`helius-rpc\\.com/\\?${["api", "key"].join("-")}=`, "i"),
  new RegExp(`${["api", "key"].join("-")}=[A-Za-z0-9-]{16,}`, "i"),
];

interface Leg {
  id: number;
  n: number;
  mint: string;
  role: string;
  price: { tier: string } | null;
}
interface Event {
  signature: string;
  kind: string;
  legs: Leg[];
}
interface EventsPage {
  events: Event[];
  nextCursor: string | null;
  summary: { events: number; before: number; after: number; tiers: Record<string, number> } | null;
}
interface Receipt {
  detail: { tier: string; trade?: { id: string | null } | null } | null;
  links: { kind: string; url: string }[];
}
interface ScanStatus {
  id: string;
  wallet: string;
  status: string;
  historyCoverage: string | null;
  pricingCoverage: Record<string, number>;
  counters: { txTotal: number; txRead: number; legsPriced: number; cgCalls: number; heliusCredits: number; stepCount: number };
  createdAt: string;
  updatedAt: string;
}

const gate: Record<string, unknown> = { prodUrl: PROD_URL, wallet: DEMO_WALLET, scanIdFrom: GATE_SCAN_ID ? "GATE_SCAN_ID" : "pasted in the UI" };
const bodies: string[] = [];
const requests: string[] = [];
let scanId = GATE_SCAN_ID ?? "";
let events: Event[] = [];

test.describe.configure({ mode: "serial" });
test.skip(!PROD_URL || !DEMO_WALLET, "set PROD_URL and DEMO_WALLET (see .dev-refs.md) to run the M2 gate against production");
test.use({ baseURL: PROD_URL });

test.beforeEach(async ({ page }) => {
  // Our own app's requests only (third-party beacons carry their own public client ids).
  page.on("request", (r) => {
    if (PROD_URL && r.url().startsWith(PROD_URL)) requests.push(`${r.method()} ${r.url()}`);
  });
  page.on("response", async (res) => {
    if (!PROD_URL || !res.url().startsWith(PROD_URL)) return;
    if (!/json|html|javascript|text/.test(res.headers()["content-type"] ?? "")) return;
    bodies.push(await res.text().catch(() => ""));
  });
});

test.afterAll(async ({}, info) => {
  writeFileSync(info.outputPath("gate-m2.json"), JSON.stringify(gate, null, 2));
  writeFileSync(info.outputPath("requests.log"), requests.join("\n"));
});

async function json<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(path);
  const text = await res.text();
  bodies.push(text);
  expect(res.status(), `${path}: ${text.slice(0, 200)}`).toBe(200);
  return JSON.parse(text) as T;
}

/** Full page for lists; the viewport for an open receipt drawer (it is fixed to the viewport). */
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: !name.includes("receipt") });
}

async function waitComplete(request: APIRequestContext, id: string): Promise<ScanStatus> {
  for (const until = Date.now() + 300_000; Date.now() < until; ) {
    const s = await json<ScanStatus>(request, `/api/scans/${id}`);
    if (s.status === "complete" || s.status === "partial" || s.status === "failed") return s;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`scan ${id} did not finish in 5 min`);
}

async function allEvents(request: APIRequestContext): Promise<{ events: Event[]; summary: EventsPage["summary"] }> {
  const first = await json<EventsPage>(request, `/api/scans/${scanId}/events?view=fix&limit=500`);
  let all = first.events;
  for (let cursor = first.nextCursor; cursor; ) {
    const next = await json<EventsPage>(request, `/api/scans/${scanId}/events?view=fix&limit=500&cursor=${encodeURIComponent(cursor)}`);
    all = [...all, ...next.events];
    cursor = next.nextCursor;
  }
  return { events: all, summary: first.summary };
}

const receiptOf = (request: APIRequestContext, leg: number) => json<{ receipt: Receipt }>(request, `/api/scans/${scanId}/events?leg=${leg}`).then((r) => r.receipt);

/**
 * The link's HTTP status as a non-browser sees it; a 403 is accepted only as Cloudflare's bot challenge. Node's
 * fetch, not Playwright's request: it stays out of the trace, so the evidence keeps no third-party page bodies.
 */
async function linkStatus(url: string): Promise<{ url: string; status: number; challenge: boolean }> {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30_000) });
  await res.body?.cancel();
  return { url, status: res.status, challenge: res.headers.get("cf-mitigated") === "challenge" };
}

async function openReceipt(page: Page, leg: number, tier: string | RegExp): Promise<ReturnType<Page["getByRole"]>> {
  await page.goto(`/scan/${scanId}?receipt=${leg}`);
  const drawer = page.getByRole("dialog", { name: "Receipt" });
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  await expect(drawer.getByTestId("receipt-tier")).toHaveAttribute("data-tier", tier);
  await expect(drawer.getByTestId("receipt-attribution")).toHaveText("Data by CoinGecko API");
  return drawer;
}

test("@prod scene 3: the demo wallet's scan completes, the fix list shows, an own_fill receipt names its CoinGecko trade", async ({ page, request }, info) => {
  test.setTimeout(420_000);
  if (!GATE_SCAN_ID) {
    await page.goto("/");
    await page.getByLabel("Wallet address").fill(DEMO_WALLET!);
    await page.getByLabel("Wallet address").press("Enter");
    await page.waitForURL(/\/scan\/[0-9a-z]{32}/, { timeout: 30_000 });
    scanId = new URL(page.url()).pathname.split("/").pop()!;
    await shot(page, info, "scene3-1-progress");
  }
  expect(scanId).toMatch(ID);
  gate.scanId = scanId;

  const scan = await waitComplete(request, scanId);
  const wallMs = Date.parse(scan.updatedAt) - Date.parse(scan.createdAt);
  Object.assign(gate, { status: scan.status, historyCoverage: scan.historyCoverage, counters: scan.counters, needsReviewReasons: scan.pricingCoverage, createdAt: scan.createdAt, updatedAt: scan.updatedAt, wallSeconds: wallMs / 1000 });
  expect(scan.wallet).toBe(DEMO_WALLET);
  expect(scan.status).toBe("complete");
  if (scan.counters.txTotal <= 2000) expect(wallMs, "≤ 3 min for a wallet of ≤ 2k transactions").toBeLessThanOrEqual(180_000);

  const fix = await allEvents(request);
  events = fix.events;
  gate.fixList = { summary: fix.summary, eventsInFixView: events.length };
  await page.goto(`/scan/${scanId}`);
  await expect(page.locator("[data-testid=fix-row]:visible").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: "Data by CoinGecko API" }).first()).toBeVisible();
  await shot(page, info, "scene3-2-fix-list");

  // The storyboard receipt: a swap whose token side is own_fill ("N tokens for X SOL").
  const swap = events.find((e) => e.kind === "swap" && e.legs.some((l) => l.role === "trade" && l.mint !== SOL && l.price?.tier === "own_fill") && e.legs.some((l) => l.role === "trade" && l.mint === SOL && l.price?.tier === "own_fill"));
  expect(swap, "a SOL↔token swap priced own_fill on both sides").toBeDefined();
  const tokenLeg = swap!.legs.find((l) => l.role === "trade" && l.mint !== SOL)!;
  const solLeg = swap!.legs.find((l) => l.role === "trade" && l.mint === SOL)!;
  const tokenReceipt = await receiptOf(request, tokenLeg.id);
  const tradeId = tokenReceipt.detail?.trade?.id ?? "";
  expect(tradeId).toMatch(/^solana_\d+_[1-9A-HJ-NP-Za-km-z]+_\d+_\d+$/);
  let drawer = await openReceipt(page, tokenLeg.id, "own_fill");
  await expect(drawer.getByTestId("receipt-trade-id")).toHaveText(tradeId);
  await shot(page, info, "scene3-3-receipt-own-fill-token");

  // The SOL side of the same swap: own_fill, and the coin is known, so all three public links are present.
  const solReceipt = await receiptOf(request, solLeg.id);
  expect(solReceipt.detail?.tier).toBe("own_fill");
  expect(solReceipt.detail?.trade?.id).toMatch(/^solana_\d+_/);
  drawer = await openReceipt(page, solLeg.id, "own_fill");
  await expect(drawer.getByTestId("receipt-trade-id")).toHaveText(solReceipt.detail!.trade!.id!);
  const links = drawer.getByTestId("receipt-links");
  const hrefs = {
    geckoterminal: await links.getByRole("link", { name: /GeckoTerminal/ }).getAttribute("href"),
    coingecko: await links.getByRole("link", { name: /CoinGecko/ }).getAttribute("href"),
    explorer: await links.getByRole("link", { name: /Solscan/ }).getAttribute("href"),
  };
  expect(hrefs.geckoterminal).toMatch(/^https:\/\/www\.geckoterminal\.com\/solana\/pools\//);
  expect(hrefs.coingecko).toMatch(/^https:\/\/www\.coingecko\.com\/en\/coins\//);
  expect(hrefs.explorer).toMatch(/^https:\/\/solscan\.io\/tx\//);
  await shot(page, info, "scene3-4-receipt-own-fill-sol-links");

  const statuses = { geckoterminal: await linkStatus(hrefs.geckoterminal!), coingecko: await linkStatus(hrefs.coingecko!), explorer: await linkStatus(hrefs.explorer!) };
  gate.receipt = { swap: swap!.signature, tokenLeg: tokenLeg.id, tokenTradeId: tradeId, solLeg: solLeg.id, solTradeId: solReceipt.detail!.trade!.id, links: statuses };
  for (const [kind, s] of Object.entries(statuses)) {
    expect(s.status === 200 || (s.status === 403 && s.challenge), `${kind} link ${s.url}: ${s.status}`).toBe(true);
  }
  expect(statuses.geckoterminal.status).toBe(200);
});

test("@prod scene 4: INR and BRL change the values with no new scan; an airdrop and a token→token implied_fill have receipts", async ({ page }, info) => {
  test.setTimeout(300_000);
  test.skip(!scanId || events.length === 0, "scene 3 did not produce a scan");
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/scans") posts += 1;
  });
  await page.goto(`/scan/${scanId}`);
  const value = page.locator("[data-testid=fix-row]:visible").first().locator("td").nth(2);
  await expect(value).toHaveText(/^\$/, { timeout: 30_000 });
  const usd = await value.textContent();
  await pickCurrency(page, "inr");
  await expect(page).toHaveURL(/[?&]fiat=inr/);
  await expect(value).toHaveText(/^₹/, { timeout: 90_000 });
  await expect(page.getByTestId("fx-label").first()).toHaveText("FX: hourly, CoinGecko");
  const inr = await value.textContent();
  await shot(page, info, "scene4-1-currency-inr");
  await pickCurrency(page, "brl");
  await expect(value).toHaveText(/^R\$/, { timeout: 90_000 });
  const brl = await value.textContent();
  await shot(page, info, "scene4-2-currency-brl");
  expect(new Set([usd, inr, brl]).size).toBe(3);
  expect(posts, "switching currency never posts a scan").toBe(0);
  gate.currency = { firstRow: { usd, inr, brl }, postApiScans: posts };

  // An airdrop (or, failing one, a token transfer-in) priced by candle or same_block.
  const isMarket = (l: Leg) => l.role === "trade" && l.mint !== SOL && (l.price?.tier === "candle" || l.price?.tier === "same_block");
  const airdrop = events.find((e) => e.kind === "airdrop_like" && e.legs.some(isMarket)) ?? events.find((e) => e.kind === "transfer_in" && e.legs.some(isMarket));
  expect(airdrop, "an airdrop / transfer-in token leg priced by candle or same_block").toBeDefined();
  const airdropLeg = airdrop!.legs.find(isMarket)!;
  await openReceipt(page, airdropLeg.id, airdropLeg.price!.tier);
  await shot(page, info, `scene4-3-receipt-airdrop-${airdropLeg.price!.tier}`);

  // A token→token swap (no SOL trade leg) with an implied_fill side.
  const implied = events.find((e) => e.kind === "swap" && e.legs.some((l) => l.role === "trade" && l.price?.tier === "implied_fill") && e.legs.filter((l) => l.role === "trade").every((l) => l.mint !== SOL));
  expect(implied, "a token→token swap with an implied_fill leg").toBeDefined();
  const impliedLeg = implied!.legs.find((l) => l.role === "trade" && l.price?.tier === "implied_fill")!;
  const drawer = await openReceipt(page, impliedLeg.id, "implied_fill");
  await expect(drawer.getByTestId("priced-first-tier").locator("[data-tier]")).toBeVisible();
  await shot(page, info, "scene4-4-receipt-implied-fill");
  gate.scene4 = { airdrop: { signature: airdrop!.signature, kind: airdrop!.kind, leg: airdropLeg.id, tier: airdropLeg.price!.tier }, impliedFill: { signature: implied!.signature, leg: impliedLeg.id } };
});

test("@prod no API key in any production response this run saw", async () => {
  test.skip(bodies.length === 0, "no production responses were captured");
  const values = [process.env.COINGECKO_API_KEY, process.env.HELIUS_API_KEY].filter((v): v is string => !!v && v.length >= 8);
  const hits = bodies.flatMap((b) => [...KEY_PATTERNS.filter((p) => p.test(b)).map((p) => `pattern ${KEY_PATTERNS.indexOf(p)}`), ...values.filter((v) => b.includes(v)).map(() => "env value")]);
  gate.keyScan = { responses: bodies.length, patterns: KEY_PATTERNS.length, envValuesChecked: values.length, hits: hits.length };
  expect(hits).toEqual([]);
});
