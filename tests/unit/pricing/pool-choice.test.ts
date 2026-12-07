// M2-05 AC3: pool choice on a real pump.fun token, 2Wkip2U5…pump, from recorded `tokenPools` (include_inactive_source)
// and `pool` data. Its bonding curve 8ZeY7Z… (pump-fun, created 2026-06-04 15:51:20) graduated at
// 2026-06-04T16:26:13Z and migrated to the PumpSwap pool GiV7bA… (created 16:26:12), per the bonding curve's
// recorded `launchpad_details`.
import { describe, expect, it } from "vitest";
import { choosePool, orderPools } from "@/core/pricing/pool-choice";
import { poolInfo, poolsWithLaunchpad } from "../../helpers/pricing2-evidence";

const MINT = "2Wkip2U5x93mjaAvoq8zaedweP73GgRtbaQhNcwXpump";
const BONDING = "8ZeY7ZBm6wFgV3nhRLSSicusBqzYpw473anXJYbDGch7";
const MIGRATED = "GiV7bAkQ6dipyPd5rFuoQeLLBJCNrRwP57dETVe6ourc";

const pools = () => poolsWithLaunchpad("pricing2/token-pools-grad.json", ["pricing2/pool-grad-bonding.json", "pricing2/pool-grad-pumpswap.json"]);

describe("pool choice (AC3)", () => {
  it("the recorded data: a bonding curve that graduated into the PumpSwap pool", () => {
    const bonding = poolInfo("pricing2/pool-grad-bonding.json");
    expect(bonding.dex).toBe("pump-fun");
    expect(bonding.launchpad).toMatchObject({ completed: true, migratedTo: MIGRATED });
    expect(pools().map((p) => p.address)).toEqual(expect.arrayContaining([BONDING, MIGRATED]));
  });

  it("before graduation: the bonding-curve pool", () => {
    const order = orderPools(MINT, new Date("2026-06-04T16:00:00Z"), pools(), { needBase: true });
    expect(order.ordered[0]!.address).toBe(BONDING);
    expect(order.why.get(BONDING)).toEqual({ code: "bonding_curve", graduatedAt: "2026-06-04T16:26:13.000Z" });
    // The migrated pool did not exist yet.
    expect(order.rejected).toEqual(expect.arrayContaining([{ pool: MIGRATED, reason: { code: "created_after_event", createdAt: "2026-06-04T16:26:12.000Z" } }]));
  });

  it("after graduation: the migrated pool; the bonding curve is rejected", () => {
    const order = orderPools(MINT, new Date("2026-06-04T17:00:00Z"), pools(), { needBase: true });
    expect(order.ordered[0]!.address).toBe(MIGRATED);
    expect(order.why.get(MIGRATED)).toEqual({ code: "migrated_pool", bondingCurve: BONDING, graduatedAt: "2026-06-04T16:26:13.000Z" });
    expect(order.ordered.map((p) => p.address)).not.toContain(BONDING);
    expect(order.rejected).toEqual(expect.arrayContaining([{ pool: BONDING, reason: { code: "graduated_before_event", graduatedAt: "2026-06-04T16:26:13.000Z" } }]));
  });

  it("at the graduation instant the migrated pool wins (completed_at is inclusive)", () => {
    const order = orderPools(MINT, new Date("2026-06-04T16:26:13Z"), pools(), { needBase: true });
    expect(order.ordered[0]!.address).toBe(MIGRATED);
  });

  it("the migrated pool comes first even when another pool has a higher reserve", () => {
    // Raise another eligible pool's reserve above the migrated pool's: the launchpad rule still wins.
    const raised = pools().map((p) => (p.address === "HmWzomKbVLmmV3ScLF5mVDPAdvzeSdhD1Qs3DBMe1fUf" ? { ...p, reserveUsd: "99999999" } : p));
    const order = orderPools(MINT, new Date("2026-12-01T00:00:00Z"), raised, { needBase: true });
    expect(order.ordered.map((p) => p.address).slice(0, 2)).toEqual([MIGRATED, "HmWzomKbVLmmV3ScLF5mVDPAdvzeSdhD1Qs3DBMe1fUf"]);
  });

  it("without launchpad details: highest reserve first; pools where the mint is the quote token are out for candles", () => {
    const plain = pools().map((p) => ({ ...p, launchpad: null }));
    const order = orderPools(MINT, new Date("2026-12-01T00:00:00Z"), plain, { needBase: true });
    expect(order.ordered[0]!.address).toBe(MIGRATED); // reserve 7,624 is the highest
    expect(order.rejected.find((r) => r.pool === "9r3AzZ7ZnqKWHmUFzPUZtx8gQVvgjWUhLrTcwkjN5gpC")!.reason).toEqual({ code: "not_base_token" });
    const trades = orderPools(MINT, new Date("2026-12-01T00:00:00Z"), plain, { needBase: false });
    expect(trades.ordered.map((p) => p.address)).toContain("9r3AzZ7ZnqKWHmUFzPUZtx8gQVvgjWUhLrTcwkjN5gpC");
  });

  it("choosePool takes the first pool with evidence and lists the skipped ones in the receipt", () => {
    const order = orderPools(MINT, new Date("2026-12-01T00:00:00Z"), pools(), { needBase: true });
    const chosen = choosePool(order, (p) => (p.address === MIGRATED ? null : "hit"), { code: "no_candle_at_time" })!;
    expect(chosen.pool.address).not.toBe(MIGRATED);
    expect(chosen.receipt.rejected).toEqual(expect.arrayContaining([{ pool: MIGRATED, reason: { code: "no_candle_at_time" } }]));
  });
});
