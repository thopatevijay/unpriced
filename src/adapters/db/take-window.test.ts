// ADR 0017: the sliding-window log in Postgres (`takeWindow`), on a LOCAL scratch database. With VITEST_REQUIRE_DB=1 a
// missing one fails instead of skipping. Short windows keep it fast; the rule does not depend on the window length.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { resolveLocalDb } from "../../../tests/helpers/local-db";
import { scratchDb } from "../../../tests/records/helpers";
import { takeWindow, windowBucket, type TakeResult, type WindowLimit } from "./rate-bucket";

const { url: baseUrl, isLocal } = resolveLocalDb();
vi.setConfig({ testTimeout: 30_000, hookTimeout: 120_000 });
let admin: Pool;
let probe: Pool;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Most grant times in any (x − windowMs, x]. */
function peak(times: readonly number[], windowMs: number): number {
  const sorted = [...times].sort((a, b) => a - b);
  let best = 0;
  for (let i = 0, j = 0; j < sorted.length; j++) {
    while (sorted[j]! - sorted[i]! >= windowMs) i++;
    best = Math.max(best, j - i + 1);
  }
  return best;
}

/** `workers` concurrent takers, each waiting the reported time when refused, for `runMs`; returns grant times (ms). */
async function hammer(key: string, config: WindowLimit, workers: number, runMs: number): Promise<number[]> {
  const grants: number[] = [];
  const end = Date.now() + runMs;
  const worker = async () => {
    while (Date.now() < end) {
      const take = await takeWindow(getDb(), key, config);
      if (take.allowed) grants.push(take.at.getTime());
      else await sleep((take.retryAfterSeconds ?? 1) * 1000);
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  return grants;
}

describe.skipIf(!isLocal)("takeWindow on Postgres (ADR 0017)", () => {
  beforeAll(async () => {
    ({ admin, probe } = await scratchDb("unpriced_window_log", baseUrl));
  });
  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  it("grants the first `limit` concurrent takes at once, then refuses with the exact wait", async () => {
    const config = windowBucket(5, 1); // span 1.1 s
    const takes = await Promise.all(Array.from({ length: 5 }, () => takeWindow(getDb(), "t:burst", config)));
    expect(takes.every((t) => t.allowed)).toBe(true);
    const refused = await takeWindow(getDb(), "t:burst", config);
    expect(refused.allowed).toBe(false);
    const wait = (refused as Extract<TakeResult, { allowed: false }>).retryAfterSeconds!;
    expect(wait).toBeGreaterThan(0.5);
    expect(wait).toBeLessThanOrEqual(1.1);
  });

  it("boundary: refused just before the oldest grant leaves the span, granted once it has", async () => {
    const config = windowBucket(2, 0.5); // span 0.55 s
    const first = await takeWindow(getDb(), "t:edge", config);
    await takeWindow(getDb(), "t:edge", config);
    const refused = await takeWindow(getDb(), "t:edge", config);
    if (!first.allowed || refused.allowed) throw new Error("expected a grant, then a refusal");
    await sleep(Math.max(0, refused.retryAfterSeconds! * 1000 - 120));
    expect((await takeWindow(getDb(), "t:edge", config)).allowed).toBe(false);
    await sleep(200);
    const later = await takeWindow(getDb(), "t:edge", config);
    expect(later.allowed).toBe(true);
    if (later.allowed) expect(later.at.getTime() - first.at.getTime()).toBeGreaterThan(550);
  });

  it("20 concurrent takers for 4 s: no span (and no vendor window) holds more than the limit; throughput near limit/span", async () => {
    const config = windowBucket(9, 1);
    const grants = await hammer("t:load", config, 20, 4_000);
    expect(peak(grants, config.spanSeconds * 1000)).toBeLessThanOrEqual(9);
    expect(peak(grants, 1000)).toBeLessThanOrEqual(9);
    // 4 s at 9 per 1.1 s is ≤ 9 × ceil(4 / 1.1) = 36; waiters poll, so allow some slack below.
    expect(grants.length).toBeGreaterThanOrEqual(27);
    expect(grants.length).toBeLessThanOrEqual(36);
    const { rows } = await probe.query<{ n: number }>("SELECT cardinality(grants) AS n FROM rate_buckets WHERE key = 't:load'");
    expect(rows[0]!.n).toBeLessThanOrEqual(9);
  });

  it("takes over a token-bucket row of the same key (grants null) and honours a lowered limit", async () => {
    await probe.query("INSERT INTO rate_buckets (key, tokens) VALUES ('t:legacy', 7.5)");
    expect((await takeWindow(getDb(), "t:legacy", windowBucket(3, 1))).allowed).toBe(true);
    expect((await takeWindow(getDb(), "t:legacy", windowBucket(3, 1))).allowed).toBe(true);
    const lowered = await takeWindow(getDb(), "t:legacy", windowBucket(1, 1));
    expect(lowered.allowed).toBe(false);
    // Two live grants and a limit of 1: the slot frees when the 2nd oldest leaves the span, not the 1st.
    if (!lowered.allowed) expect(lowered.retryAfterSeconds!).toBeGreaterThan(0.9);
  });
});
