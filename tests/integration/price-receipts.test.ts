// M2-07 (owner decision on #24): the receipts the drawer reads, pinned on recorded scans end to end (docker Postgres,
// recorded Helius pages and recorded CoinGecko responses replayed by path and query; no network, no key):
//   - implied_fill is on the derived leg only; it stores which leg was priced first, by which tier, and the exact swap
//     ratio, also when one side is SOL; the leg priced first carries its own tier (owner decision 2, 2026-12-07);
//   - a swap leg whose other side is priced is never valued at the dead-token $0 (owner decision 1): the large
//     wallet's 3FGG1Pug…1ezpeR sale is priced from the SOL it received;
//   - USDC legs are priced by stable_reference from CoinGecko's coin price, never "no market", with a receipt;
//   - every pool choice is a code (no engine prose reaches the receipt).
// Runs when TEST_DATABASE_URL (or DATABASE_URL_UNPOOLED) is a LOCAL Postgres; VITEST_REQUIRE_DB=1 fails instead of skipping.
import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertScan } from "@/adapters/db";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createHeliusClient } from "@/adapters/helius/client";
import { createLogger } from "@/adapters/logging/logger";
import { fromRaw, div, mul, rational, toFraction, type Rational } from "@/core/pricing/rational";
import { isReferenceMint, SOL_MINT, USDC_MINT } from "@/core/pricing/reference-assets";
import type { PriceReceipt } from "@/core/pricing/types";
import { newScanId } from "@/core/scans/ids";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { runPriceChunk } from "@/workflows/price";
import { runReadChunk } from "@/workflows/read-history";
import { scanReplayFetch } from "../helpers/coingecko-scan-replay";
import { replayFetch, WALLET_SCRIPTS } from "../helpers/helius-replay";
import { resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
const TEST_DB = "unpriced_price_receipts_test";
const KEY = `m207-sentinel-${randomBytes(8).toString("hex")}`;
const log = createLogger({ level: "silent" });
const fraction = (text: string): Rational => {
  const [n, d] = text.split("/");
  return rational(BigInt(n ?? "0"), BigInt(d ?? "1"));
};

interface Row {
  event_id: number;
  signature: string;
  n: number;
  mint: string;
  raw_amount: string;
  decimals: number;
  role: string;
  direction: string;
  tier: string;
  reason: string | null;
  usd_unit_price: string | null;
  receipt_detail: PriceReceipt | null;
}

describe.skipIf(!isLocal)("receipts on recorded scans (M2-07)", () => {
  let admin: Pool;
  let probe: Pool;
  const rows: Record<string, Row[]> = {};

  async function scan(label: string, fixtures: string): Promise<Row[]> {
    await probe.query("TRUNCATE trade_price_cache, ohlc_cache, ohlc_cache_windows");
    const { address, script } = WALLET_SCRIPTS[label]!;
    const id = newScanId();
    const db = getDb();
    await insertScan(db, { id, wallet: address, status: "pricing" });
    const helius = createHeliusClient({ rpcUrl: "https://mainnet.helius-rpc.com/?api-key=replay", fetch: replayFetch(script).fetch });
    while (!(await runReadChunk({ db, client: helius, log, maxTransactions: 20_000 }, id, false)).done);
    const replay = scanReplayFetch(fixtures);
    const market = createCoingeckoMarket({ apiKey: KEY, db, scanId: id, fetch: replay.fetch, logger: log, sleep: async () => {} });
    while (!(await runPriceChunk({ db, market, log, budgetMs: 120_000 }, id, false)).done);
    expect(replay.misses).toEqual([]);
    const { rows: out } = await probe.query<Row>(
      `SELECT l.event_id, e.signature, l.n, l.mint, l.raw_amount, l.decimals, l.role, l.direction::text AS direction, pa.tier,
              pa.reason, pa.usd_unit_price::text AS usd_unit_price, pa.receipt_detail
       FROM legs l JOIN events e ON e.id = l.event_id JOIN price_assignments pa ON pa.leg_id = l.id
       WHERE e.scan_id = $1 ORDER BY l.event_id, l.n`,
      [id],
    );
    return out;
  }

  beforeAll(async () => {
    admin = new Pool({ connectionString: baseUrl, max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    const url = new URL(baseUrl);
    url.pathname = `/${TEST_DB}`;
    process.env.DATABASE_URL = url.toString();
    probe = new Pool({ connectionString: url.toString(), max: 2 });
    await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
    rows.pump = await scan("pumpfun-trader", "price-scan-3v1tqulu");
    rows.pre2022 = await scan("pre-dec-2022", "price-scan-3mt4sd5t");
    rows.stable = await scan("stable-only", "price-scan-7ls3xt1t");
    rows.large = await scan("large-wallet", "price-scan-3tamjqzh");
  }, 300_000);

  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  it("implied_fill: the derived leg names the leg priced first and its tier, and carries the exact on-chain swap ratio", () => {
    const implied = [...rows.pump!, ...rows.pre2022!].filter((r) => r.tier === "implied_fill");
    expect(implied.length).toBeGreaterThan(0);
    let withReference = 0;
    for (const r of implied) {
      const d = r.receipt_detail!.implied!;
      const pair = [...rows.pump!, ...rows.pre2022!].filter((x) => x.event_id === r.event_id && x.role === "trade");
      const first = pair.find((x) => x.n === d.pricedFirstLeg)!;
      const other = pair.find((x) => x.n === d.otherLeg)!;
      expect([first.mint, other.mint]).toEqual([d.pricedFirstMint, d.otherMint]);
      // Owner decision 2: only the derived leg is implied_fill; the first carries the tier that priced it.
      expect(r.n).toBe(other.n);
      expect(r.receipt_detail!.role).toBe("derived");
      const firstRow = [...rows.pump!, ...rows.pre2022!].find((x) => x.event_id === r.event_id && x.n === first.n)!;
      expect(firstRow.tier).toBe(d.pricedFirstTier);
      expect(firstRow.receipt_detail!.role).toBe("liquid");
      expect(firstRow.receipt_detail!.implied ?? null).toBeNull();
      expect(d.ratio).toBe(toFraction(div(fromRaw(other.raw_amount, other.decimals), fromRaw(first.raw_amount, first.decimals))));
      if (isReferenceMint(first.mint) || isReferenceMint(other.mint)) withReference += 1;
    }
    // The recorded pump.fun trader has SOL↔token swaps priced this way: the drawer can name both sides and the ratio.
    expect(withReference).toBeGreaterThan(0);
  });

  it("never $0 a priced swap: the large wallet's 3FGG1Pug…1ezpeR sale is priced from the SOL it received", () => {
    const sig = "3FGG1PugXncApqmHwwtrF9S8gcxQCNWFfAAMd1TjixXgepqGdMwK8rnozSuxZQi7qaTq8XRxSiaz8EXsot1ezpeR";
    const pair = rows.large!.filter((r) => r.signature === sig && r.role === "trade");
    expect(pair).toHaveLength(2);
    const sol = pair.find((r) => r.mint === SOL_MINT)!;
    const token = pair.find((r) => r.mint !== SOL_MINT)!;
    expect(token.direction).toBe("out");
    // The SOL received keeps the tier that priced it; the token sold is derived from it, never the $0 "no market".
    expect(["needs_review", "implied_fill", "inactive_source"]).not.toContain(sol.tier);
    expect(sol.receipt_detail!.role).toBe("liquid");
    expect(token.tier).toBe("implied_fill");
    expect(token.receipt_detail!.label ?? null).toBeNull();
    expect(token.receipt_detail!.implied).toMatchObject({ pricedFirstLeg: sol.n, pricedFirstMint: SOL_MINT, pricedFirstTier: sol.tier, otherLeg: token.n, otherMint: token.mint });
    expect(token.receipt_detail!.receiptIds[0]).toBe(sol.receipt_detail!.receiptIds[0]);
    // Value sold = value received, exactly.
    const value = (r: Row) => mul(fraction(r.receipt_detail!.unitPriceExact), fromRaw(r.raw_amount, r.decimals));
    expect(toFraction(value(token))).toBe(toFraction(value(sol)));
    expect(Number(token.usd_unit_price)).toBeGreaterThan(0);
    // No two-sided swap in the recorded scans has a $0 "no market" leg while its other side is priced on its own.
    for (const set of Object.values(rows)) {
      for (const r of set.filter((x) => x.role === "trade" && x.receipt_detail?.label === "no market")) {
        const other = set.filter((x) => x.event_id === r.event_id && x.role === "trade" && x.n !== r.n);
        const priced = other.filter((x) => x.tier !== "needs_review" && x.tier !== "inactive_source");
        expect(other.length !== 1 || priced.length === 0).toBe(true);
      }
    }
  });

  it("USDC legs are priced from CoinGecko's coin price (stable_reference), never left as no market", () => {
    for (const set of [rows.pump!, rows.pre2022!, rows.stable!]) {
      const usdc = set.filter((r) => r.mint === USDC_MINT && r.role !== "fee");
      expect(usdc.length).toBeGreaterThan(0);
      expect(usdc.filter((r) => r.reason === "no_market")).toEqual([]);
      for (const r of usdc.filter((x) => x.tier === "stable_reference")) {
        expect(r.receipt_detail).toMatchObject({ source: "coin_price", sourceMint: USDC_MINT, coinPrice: { coinId: "usd-coin", vsCurrency: "usd", interval: "hourly" } });
      }
    }
    expect(rows.stable!.every((r) => r.tier !== "needs_review")).toBe(true);
    expect(rows.pump!.filter((r) => r.tier === "stable_reference").length).toBeGreaterThan(0);
  });

  it("M3-10 (ADR 0015): the pre-Dec-2022 wallet's SOL legs are priced from CoinGecko's hourly SOL price, none left as no market", () => {
    const sol = rows.pre2022!.filter((r) => r.mint === SOL_MINT);
    expect(sol.filter((r) => r.reason === "no_market")).toEqual([]);
    const coin = sol.filter((r) => r.tier === "stable_reference");
    // Fee, rent and trade legs from 2021–2025: before the canonical SOL/USDC pool's first candle.
    expect(new Set(coin.map((r) => r.role))).toEqual(new Set(["fee", "rent", "trade", "platform_fee"]));
    for (const r of coin) {
      const d = r.receipt_detail!;
      expect(d).toMatchObject({ tier: "stable_reference", source: "coin_price", sourceMint: SOL_MINT, coinPrice: { coinId: "solana", vsCurrency: "usd", interval: "hourly" } });
      expect(r.usd_unit_price).not.toBeNull();
      expect(Number(r.usd_unit_price)).toBeGreaterThan(0);
      // The receipt holds the request's receipt id and the point; never the key or a response body.
      expect(JSON.stringify(d)).not.toContain(KEY);
      expect(JSON.stringify(d)).not.toMatch(/"prices"|api[-_]?key/i);
    }
    expect(coin.length).toBeGreaterThanOrEqual(50);
  });

  it("every pool choice in a receipt is a code with values, never engine prose", () => {
    const choices = Object.values(rows).flat().map((r) => r.receipt_detail?.poolChoice).filter((c) => c !== null && c !== undefined);
    expect(choices.length).toBeGreaterThan(0);
    for (const c of choices) {
      expect(typeof c.reason.code).toBe("string");
      for (const x of c.rejected) expect(typeof x.reason.code).toBe("string");
      expect(JSON.stringify(c)).not.toMatch(/reserve_in_usd|highest reserve|canonical SOL\/USDC pool for SOL/);
    }
  });
});
