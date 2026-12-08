// M4-06: helpers shared by the keyless e2e specs (hero, a11y), which run against the one app and replay server that
// playwright.config.ts's webServer starts.
import { execFileSync } from "node:child_process";
import { expect, type Page } from "@playwright/test";
import { REPLAY_URL, e2eDbUrl } from "./ports";
import type { Injection } from "./replay-server";

export const TERMINAL = ["complete", "partial", "failed"] as const;

export async function json<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  expect(res.ok(), `${path}: ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

/** Starts a scan through the public API (the start page's own call) and returns its id. */
export async function startScan(page: Page, wallet: string): Promise<string> {
  const res = await page.request.post("/api/scans", { data: { wallet } });
  expect([200, 202]).toContain(res.status());
  return ((await res.json()) as { id: string }).id;
}

export async function waitForTerminal(page: Page, id: string, timeoutMs = 240_000): Promise<string> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; ) {
    const { status } = await json<{ status: string }>(page, `/api/scans/${id}`);
    if ((TERMINAL as readonly string[]).includes(status)) return status;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`scan ${id} did not finish in ${timeoutMs} ms`);
}

/** Polls the events endpoint until this scan's rates for `fiat` are in fx_hourly (the background load is done). */
export async function waitForRates(page: Page, id: string, fiat: string): Promise<void> {
  for (const until = Date.now() + 120_000; Date.now() < until; ) {
    const body = await json<{ fxStatus: string }>(page, `/api/scans/${id}/events?view=fix&fiat=${fiat}`);
    if (body.fxStatus === "ready") return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${fiat} rates did not load`);
}

/** Declares an outage on the replay server (counted as injected; see tests/e2e/replay-server.ts). */
export async function injectOutage(rule: Injection): Promise<void> {
  const res = await fetch(`${REPLAY_URL}/__replay/inject`, { method: "POST", body: JSON.stringify(rule) });
  if (!res.ok) throw new Error(`inject: ${res.status} ${await res.text()}`);
}

/**
 * M3-01's real recording step replayed from tests/fixtures/coingecko/records into the e2e database (in-process replay,
 * no network): a completed scan with dead-market records (tests/helpers/seed-dead-records.ts).
 */
export function seedDeadRecords(): { scanId: string; deadMint: string | null; mints: number; dead: number; misses: number } {
  const out = execFileSync("pnpm", ["exec", "tsx", "tests/helpers/seed-dead-records.ts"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: e2eDbUrl() } });
  return JSON.parse(out.trim().split("\n").pop()!) as ReturnType<typeof seedDeadRecords>;
}

/** A complete scan row for `wallet` (tests/helpers/seed-cleanup-scan.ts), for the cleanup page (M4-03). */
export function seedCleanupScan(wallet: string): string {
  const out = execFileSync("pnpm", ["exec", "tsx", "tests/helpers/seed-cleanup-scan.ts", wallet], { encoding: "utf8", env: { ...process.env, DATABASE_URL: e2eDbUrl() } });
  return (JSON.parse(out.trim().split("\n").pop()!) as { scanId: string }).scanId;
}

/**
 * Waits for React to hydrate main, h1 and every input. Before that the browser may have touched server-rendered
 * inputs, and React reports the difference as a hydration mismatch (BL-01 7505079694).
 */
export async function hydrated(p: Page): Promise<void> {
  await expect
    .poll(
      () =>
        p.evaluate(() => {
          const nodes = [...document.querySelectorAll("main, h1, input")];
          return nodes.length > 0 && nodes.every((n) => Object.keys(n).some((k) => k.startsWith("__reactFiber$")));
        }),
      { message: "React hydrated main, h1 and every input", timeout: 30_000 },
    )
    .toBe(true);
}
