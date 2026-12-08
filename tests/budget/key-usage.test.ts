// M4-05 AC 1: replayed `GET /key` readings at 49%, 50% and 81% of the monthly credit fire exactly the 50% and the 80%
// alert, once each; a repeat reading fires nothing. The recorded /key body (tests/fixtures/coingecko/key/key.json) is
// replayed through the real SDK, transport and adapter with only `current_total_monthly_calls` changed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { alertDedupeKey, checkCreditUsage, KEY_CHECK_BUCKET_KEY, type CreditAlert } from "@/adapters/coingecko/key-usage";
import { createLogger } from "@/adapters/logging/logger";
import { getDb } from "@/db/client";
import { fixture, replay, type Replay } from "../helpers/coingecko-replay";
import { freshDb, isLocal, type BudgetDb } from "./db";

const MONTHLY = 500_000;
const NOW = new Date("2026-12-20T12:00:00Z");
const log = createLogger({ level: "silent" });

/** The recorded /key body with the account's used calls set to `pct` of the monthly credit. */
const keyAt = (pct: number) =>
  fixture("key/key.json", (b) => ({ ...(b as object), current_total_monthly_calls: Math.round((MONTHLY * pct) / 100), current_remaining_monthly_calls: MONTHLY - Math.round((MONTHLY * pct) / 100) }));

describe.skipIf(!isLocal)("credit alerts (M4-05)", () => {
  let t: BudgetDb;
  const alerts: CreditAlert[] = [];

  beforeAll(async () => {
    t = await freshDb("unpriced_budget_key_test");
  });
  afterAll(async () => t?.close());

  function check(r: Replay, throttle = false, now = NOW) {
    const market = createCoingeckoMarket({ apiKey: "CG-budget-sentinel", baseUrl: "https://pro-api.coingecko.com/api/v3", db: getDb(), fetch: r.fetch, breaker: createBreaker(), logger: log, sleep: async () => {} });
    return checkCreditUsage({ db: getDb(), market, logger: log, alert: (a) => void alerts.push(a), now: () => now }, { throttle });
  }

  it("49% fires nothing; 50% fires the 50% alert; 81% fires only the 80% alert; repeats fire nothing", async () => {
    const at49 = await check(replay(keyAt(49)));
    expect(at49).toMatchObject({ usedThisMonth: 245_000, monthlyCredit: MONTHLY, fired: [] });

    expect((await check(replay(keyAt(50))))?.fired).toEqual([50]);
    expect((await check(replay(keyAt(50))))?.fired).toEqual([]);

    const at81 = await check(replay(keyAt(81)));
    expect(at81?.fired).toEqual([80]);
    expect(at81?.ratio).toBeCloseTo(0.81, 5);
    expect((await check(replay(keyAt(81))))?.fired).toEqual([]);

    expect(alerts.map((a) => a.thresholdPct)).toEqual([50, 80]);
    expect(alerts.every((a) => a.month === "2026-12" && a.monthlyCredit === MONTHLY)).toBe(true);
    const { rows } = await t.probe.query("SELECT key, tokens FROM rate_buckets WHERE key LIKE 'coingecko:credit-alert:%' ORDER BY key");
    expect(rows).toEqual([
      { key: alertDedupeKey("2026-12", 50), tokens: "1" },
      { key: alertDedupeKey("2026-12", 80), tokens: "1" },
    ]);
  });

  it("a new month alerts again (once)", async () => {
    const before = alerts.length;
    const jan = new Date("2027-01-02T00:00:00Z");
    expect((await check(replay(keyAt(81)), false, jan))?.fired).toEqual([50, 80]);
    expect((await check(replay(keyAt(81)), false, jan))?.fired).toEqual([]);
    expect(alerts.length - before).toBe(2);
  });

  it("throttled: at most one GET /key per 10 minutes, shared through rate_buckets", async () => {
    await t.probe.query("DELETE FROM rate_buckets WHERE key = $1", [KEY_CHECK_BUCKET_KEY]);
    const first = replay(keyAt(10));
    expect(await check(first, true)).not.toBeNull();
    expect(first.requests).toHaveLength(1);
    const second = replay(keyAt(10));
    expect(await check(second, true)).toBeNull();
    expect(second.requests).toHaveLength(0);
  });

  it("no key, numbers only: the alert carries no secret", () => {
    expect(JSON.stringify(alerts)).not.toContain("CG-budget-sentinel");
  });
});
