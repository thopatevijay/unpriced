// M4-06: the storyboard's hero flow, end to end in a real browser, with no keys (ADR 0011 path 3). The app and the
// replay server come from playwright.config.ts's webServer; every vendor response is a recorded real one, and an
// unrecorded request fails the run (global teardown).
// The wallet is the pump.fun trader (a real public wallet, tests/fixtures/helius/pumpfun-trader): its full scan is
// recorded (price step M2-06 + M3-10, FX M2-07, recording step M4-06) and the Koinly "Missing prices" fixture is its
// own Koinly import (M0-06). It, not the demo wallet, is the e2e hero (owner decision 2026-12-08, BL-01 7507301085).
// Step 7 opens a dead-token record of M3-01's recorded records: the pump.fun trader has no dead token today.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { pickCurrency } from "../helpers/currency-picker";
import { WALLET_SCRIPTS } from "../helpers/helius-replay";
import { hydrated, json, seedCleanupScan, seedDeadRecords, waitForRates, waitForTerminal } from "./harness";
import { hasCoingeckoRecordings, hasDeadRecordFixtures, RECORD_HINT } from "./replay-set";

const HERO = WALLET_SCRIPTS["pumpfun-trader"]!.address;
const CLEANUP_WALLET = "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY"; // tests/fixtures/wallets.json dead_token_wallet
const KOINLY = readFileSync("tests/fixtures/koinly/missing-rates-sample.csv", "utf8");
const ATTRIBUTION = "Data by CoinGecko API";

interface ApiEvent {
  tier: string | null;
  primaryLeg: number | null;
  legs: { id: number; n: number; price: { tier: string } | null }[];
}
interface ApiPage {
  events: ApiEvent[];
  nextCursor: string | null;
  summary: { tiers: Record<string, number> } | null;
  receipt: { detail: { trade: { id: string | null } | null } | null } | null;
}

let scanId = "";

test.describe.configure({ mode: "serial" });
test.skip(!hasCoingeckoRecordings(), RECORD_HINT);

const rows = (page: Page) => page.locator("[data-testid=fix-row]:visible");

/** Every event of the fix view (the API pages at most 500 per call). */
async function allEvents(page: Page): Promise<ApiEvent[]> {
  let out: ApiEvent[] = [];
  for (let cursor: string | null = ""; cursor !== null; ) {
    const next: ApiPage = await json<ApiPage>(page, `/api/scans/${scanId}/events?view=fix&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out = [...out, ...next.events];
    cursor = next.nextCursor;
  }
  return out;
}

test("1. paste the wallet → progress → complete", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await hydrated(page);
  await page.getByLabel("Wallet address").fill(HERO);
  await page.getByRole("button", { name: "Scan wallet" }).click();
  await page.waitForURL(/\/scan\/[0-9a-z]{32}$/, { timeout: 60_000 });
  scanId = new URL(page.url()).pathname.split("/").pop()!;
  // Progress: the scan panel shows while the scan reads and prices, then gives way to the fix list. Replayed with no
  // network latency, and with a scan's first calls no longer queued (ADR 0017), the scan can finish before the page
  // paints; the panel itself is covered by the a11y "progress" and skeleton specs.
  await expect(page.getByTestId("scan-state").or(page.getByTestId("fix-count")).first()).toBeVisible();
  expect(await waitForTerminal(page, scanId)).toBe("complete");
  await expect(page.getByTestId("fix-count")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("scan-state")).toHaveCount(0);
});

test("2. the fix list shows events with their evidence tiers", async ({ page }) => {
  await page.goto(`/scan/${scanId}`);
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
  const fix = await json<ApiPage>(page, `/api/scans/${scanId}/events?view=fix`);
  expect(Object.keys(fix.summary!.tiers)).toEqual(expect.arrayContaining(["own_fill", "candle"]));
  const tiers = await page.locator("[data-testid=fix-row]:visible [data-testid=tier-badge]").evaluateAll((els) => els.map((el) => el.getAttribute("data-tier")));
  expect(tiers.length).toBeGreaterThan(0);
  expect(tiers.every((t) => t !== null)).toBe(true);
  await expect(page.locator("footer").getByRole("link", { name: ATTRIBUTION })).toBeVisible();
});

test("3. an own_fill receipt names the matched CoinGecko trade and links its pool", async ({ page }) => {
  await page.goto(`/scan/${scanId}?tier=own_fill`);
  const button = rows(page).first().locator("[data-receipt-leg]");
  const legId = Number(await button.getAttribute("data-receipt-leg"));
  await button.click();
  const drawer = page.getByRole("dialog", { name: "Receipt" });
  await expect(drawer.getByTestId("receipt-tier")).toHaveAttribute("data-tier", "own_fill");
  const truth = await json<ApiPage>(page, `/api/scans/${scanId}/events?leg=${legId}`);
  const tradeId = truth.receipt!.detail!.trade!.id!;
  expect(tradeId).toMatch(/^solana_\d+_[1-9A-HJ-NP-Za-km-z]+_\d+_\d+$/);
  await expect(drawer.getByTestId("receipt-trade-id")).toHaveText(tradeId);
  await expect(drawer.getByTestId("receipt-request").first()).toContainText(/^GET \/onchain\/networks\/solana\/wallets\/.+\/trades\?/);
  await expect(drawer.getByTestId("receipt-links").getByRole("link", { name: /Pool on GeckoTerminal/ })).toHaveAttribute("href", /^https:\/\/www\.geckoterminal\.com\/solana\/pools\//);
  await expect(drawer.getByTestId("receipt-attribution")).toHaveText(ATTRIBUTION);
});

test("4. switch to INR, then BRL", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto(`/scan/${scanId}`);
  const value = rows(page).first().locator("td").nth(2);
  await expect(value).toHaveText(/^\$/, { timeout: 30_000 });
  await pickCurrency(page, "inr");
  await expect(page).toHaveURL(/[?&]fiat=inr/);
  await waitForRates(page, scanId, "inr");
  await expect(value).toHaveText(/^₹/, { timeout: 90_000 });
  await pickCurrency(page, "brl");
  await expect(page).toHaveURL(/[?&]fiat=brl/);
  await waitForRates(page, scanId, "brl");
  await expect(value).toHaveText(/^R\$/, { timeout: 90_000 });
});

test("5. an implied_fill and a candle event are visible", async ({ page }) => {
  const events = await allEvents(page);
  for (const tier of ["implied_fill", "candle"]) {
    // implied_fill prices the token side of a swap from its other side, so it is a leg's tier, not always the event's.
    const leg = events.flatMap((e) => e.legs).find((l) => l.price?.tier === tier);
    expect(leg, `a ${tier} leg in the hero scan`).toBeDefined();
    await page.goto(`/scan/${scanId}?receipt=${leg!.id}`);
    const drawer = page.getByRole("dialog", { name: "Receipt" });
    await expect(drawer.getByTestId("receipt-tier")).toHaveAttribute("data-tier", tier);
    await expect(drawer.getByTestId("receipt-attribution")).toHaveText(ATTRIBUTION);
    if (tier === "implied_fill") await expect(drawer.getByTestId("priced-first-tier").locator("[data-tier]")).toBeVisible();
  }
  await page.goto(`/scan/${scanId}?tier=candle`);
  await expect(page.locator("[data-testid=fix-row]:visible [data-testid=tier-badge][data-tier=candle]").first()).toBeVisible({ timeout: 30_000 });
});

test("6. drop the Koinly file → its rows are highlighted as matched", async ({ page }) => {
  await page.goto(`/scan/${scanId}`);
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
  await hydrated(page);
  const details = page.getByTestId("koinly-drop").first();
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  // A real drag-and-drop of the fixture (M0-06's Koinly "Missing prices" export of this wallet); parsed in the browser.
  await page.getByTestId("koinly-zone").evaluate((zone, csv) => {
    const dt = new DataTransfer();
    dt.items.add(new File([csv], "koinly-missing-prices.csv", { type: "text/csv" }));
    zone.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    zone.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, KOINLY);
  await expect(page.getByTestId("koinly-summary-line")).toContainText("of your 21 Koinly errors", { timeout: 60_000 });
  const filter = page.getByTestId("koinly-filter");
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  const matched = page.locator('tr[data-testid="fix-row"][data-koinly="true"]');
  await expect(matched.first()).toBeVisible();
  await expect(page.locator('tr[data-testid="fix-row"]')).toHaveCount(await matched.count());
});

test("7. a dead token's record page", async ({ page }) => {
  test.skip(!hasDeadRecordFixtures(), RECORD_HINT);
  test.setTimeout(180_000);
  const seeded = seedDeadRecords();
  expect(seeded).toMatchObject({ dead: 4, misses: 0 });
  await page.goto(`/scan/${seeded.scanId}/dead`);
  await expect(page.getByTestId("dead-list")).toBeVisible({ timeout: 30_000 });
  await page.goto(`/scan/${seeded.scanId}/dead/${seeded.deadMint}`);
  await expect(page.getByTestId("dead-record")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("dead-mint").first()).toContainText(seeded.deadMint!.slice(0, 6));
  await expect(page.getByTestId("dead-attribution").first()).toContainText(ATTRIBUTION);
  // BL-01 7521767641: every chart label, measured in the browser's own font, lies inside the viewBox (never clipped).
  const outside = await page.getByTestId("dead-chart").evaluate((svg: SVGSVGElement) => {
    const vb = svg.viewBox.baseVal;
    return [...svg.querySelectorAll("text")]
      .map((t) => ({ text: t.textContent, box: t.getBBox() }))
      .filter(({ box }) => box.x < vb.x || box.x + box.width > vb.x + vb.width)
      .map(({ text, box }) => `${text} [${box.x.toFixed(1)}, ${(box.x + box.width).toFixed(1)}] of ${vb.width}`);
  });
  expect(outside).toEqual([]);
});

test("8. Koinly Custom Prices download (content checked) and the generic JSON export", async ({ page }) => {
  await page.goto(`/scan/${scanId}/export/koinly`);
  const card = page.getByTestId("koinly-step").first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const [csvDownload] = await Promise.all([page.waitForEvent("download"), card.getByTestId("koinly-download").click()]);
  expect(csvDownload.suggestedFilename()).toMatch(/^unpriced-[A-Za-z0-9]+-[1-9A-HJ-NP-Za-km-z]{8}\.csv$/);
  const csv = readFileSync((await csvDownload.path())!, "utf8");
  const [header, ...lines] = csv.trimEnd().split("\n");
  expect(header).toBe("Date,Rate,Source");
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line.split(",")).toHaveLength(3);

  await page.goto(`/scan/${scanId}/export`);
  await hydrated(page);
  await page.getByTestId("export-tool-other").check();
  const [jsonDownload] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-download-json").click()]);
  const exported = JSON.parse(readFileSync((await jsonDownload.path())!, "utf8")) as {
    attribution: string;
    scan: { wallet: string };
    events: { legs: { tier: string | null }[] }[];
  };
  expect(exported.attribution).toBe(ATTRIBUTION);
  expect(exported.scan.wallet).toBe(HERO);
  expect(exported.events.length).toBeGreaterThan(0);
  expect(exported.events.flatMap((e) => e.legs.map((l) => l.tier))).toContain("own_fill");
});

test("9. the cleanup page shows the plan and simulates (replayed simulateTransaction); no signing", async ({ page }) => {
  test.setTimeout(120_000);
  // The hero has no empty token account today (recorded 2026-12-08): its page is the real empty state, with the
  // accounts it leaves alone and why.
  await page.goto(`/scan/${scanId}/cleanup`);
  await expect(page.getByTestId("cleanup-empty")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("cleanup-excluded")).toBeVisible();
  // Plan + Simulate on a real public wallet that has empty accounts (tests/fixtures/wallets.json dead_token_wallet):
  // the plan endpoint's getTokenAccountsByOwner, then the browser's getMultipleAccounts, getLatestBlockhash and
  // simulateTransaction through /api/rpc, all replayed. No wallet is connected, so nothing can be signed.
  await page.goto(`/scan/${seedCleanupScan(CLEANUP_WALLET)}/cleanup`);
  const rows = page.locator("[data-testid=cleanup-row]:visible, [data-testid=cleanup-account]:visible");
  await expect(rows).toHaveCount(10, { timeout: 30_000 });
  await expect(page.getByTestId("cleanup-promise")).toHaveText("Only empty accounts. Nothing is sold or burned.");
  await expect(page.getByTestId("cleanup-total")).toHaveText("0.0203928 SOL to get back");
  await hydrated(page);
  await page.getByTestId("cleanup-simulate").click();
  await expect(page.getByTestId("cleanup-sim-result")).toContainText("Simulation confirms 0.0203928 SOL back from 10 accounts.", { timeout: 30_000 });
  await expect(page.locator("[data-testid=cleanup-status][data-status=ready]:visible")).toHaveCount(10);
  const sign = page.getByTestId("cleanup-sign");
  await expect(sign).toBeDisabled();
  await expect(page.getByTestId("cleanup-sign-reason")).toHaveAttribute("data-block", "connect");
});
