// M3-04: GET /api/scans/:id/exports/:format against a real Postgres (the exports adapter + handler). Skips unless
// TEST_DATABASE_URL / DATABASE_URL_UNPOOLED is local; refuses any non-local host.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertPriceAssignments, insertScan, upsertDeadRecords, upsertEvents, upsertLegs, upsertReceipt } from "@/adapters/db";
import { createExportHandler } from "@/app/api/scans/exports-handler";
import { ATTRIBUTION } from "@/core/exports/csv";
import { EXPORT_FORMATS } from "@/core/exports/formats";
import { exportJsonSchema } from "@/core/exports/generic";
import type { Leg } from "@/core/ledger/types";
import { SOL_MINT } from "@/core/pricing/reference-assets";
import { newScanId } from "@/core/scans/ids";
import * as schema from "@/db/schema";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url, isLocal } = resolveLocalDb();
const TOKEN = "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4";
const ORIGIN = "http://localhost:3300";

const leg = (n: number, mint: string, rawAmount: string, decimals: number, direction: Leg["direction"], role: Leg["role"] = "trade"): Leg => ({
  n, mint, rawAmount, decimals, direction, role, uiMultiplier: null,
});

describe.skipIf(!isLocal)("exports API (M3-04)", () => {
  let pool: Pool;
  let admin: Pool | undefined;
  let db: NodePgDatabase<typeof schema>;
  let scanId: string;
  let handler: ReturnType<typeof createExportHandler>;
  const get = (format: string, query = "") => handler(scanId, format, new URL(`${ORIGIN}/api/scans/${scanId}/exports/${format}${query}`));

  beforeAll(async () => {
    const scratch = await createScratch(url, "unpriced_exports_api_test");
    admin = scratch.admin;
    pool = new Pool({ connectionString: scratch.url, max: 2 });
    db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    scanId = newScanId();
    await insertScan(db, { id: scanId, wallet: "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk", historyCoverage: "truncated", historyCoverageReason: "tx_cap", status: "partial" });
    const [swap, spam] = await upsertEvents(db, scanId, [
      { signature: `swap-${scanId}`, ixIndex: 0, slot: 1, blockTime: new Date("2024-03-05T05:03:46Z"), kind: "swap", notes: null },
      { signature: `spam-${scanId}`, ixIndex: 0, slot: 2, blockTime: new Date("2024-03-06T00:00:00Z"), kind: "spam", notes: null },
    ]);
    const swapLegs = await upsertLegs(db, swap!.id, [
      leg(0, TOKEN, "2955673", 6, "in"),
      leg(1, SOL_MINT, "55000000", 9, "out"),
      leg(2, SOL_MINT, "53512", 9, "out", "fee"),
    ]);
    const [spamLeg] = await upsertLegs(db, spam!.id, [leg(0, "BRuk8k4wdjw9niJWJP4EztDqytC9g9qdY6zy6uwuXhrC", "1", 0, "in")]);
    const receiptId = await upsertReceipt(db, {
      endpoint: "/onchain/networks/solana/tokens/x/trades", params: { scan: scanId }, fetchedAt: new Date(), responseSha256: "b".repeat(64),
      pool: null, dex: null, block: null, candleTs: null, liquidityUsd: null, publicLinks: [],
    });
    await insertPriceAssignments(db, [
      { legId: swapLegs[0]!, tier: "own_fill", usdUnitPrice: "2.41349432092115738107700006056", receiptId, reason: null },
      { legId: swapLegs[1]!, tier: "own_fill", usdUnitPrice: "129.7", receiptId, reason: null },
      { legId: swapLegs[2]!, tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "no_market" },
      { legId: spamLeg!, tier: "needs_review", usdUnitPrice: null, receiptId: null, reason: "spam_excluded" },
    ]);
    await upsertDeadRecords(db, scanId, [{
      mint: TOKEN, lastTradeAt: new Date("2024-04-01T00:00:00Z"), lastTradeUsd: "0.5", lastTradePriceUsd: "0.25", lastTradePriceSource: "day_close", liquiditySeries: [{ day: "2024-04-01", reserveUsd: "10", volumeUsd: "1" }],
      reserveUsdNow: "3", poolStatus: [], topHolderShare: null, securityFlags: null, deadRule: "no_trade_30d", recordCoverage: ["top_holder_share", "security_flags"], receiptIds: [receiptId],
      factReceipts: { last_trade_at: [receiptId], last_trade_usd: [receiptId], liquidity_series: [receiptId], reserve_usd_now: [receiptId], pool_status: [receiptId], dead_rule: [receiptId], last_trade_price_usd: [receiptId] },
    }]);
    handler = createExportHandler({ db: () => db, now: () => new Date("2026-12-07T00:00:00Z") });
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.end();
  });

  it.each(EXPORT_FORMATS)("%s returns 200 on a `partial` scan (M3-01: treated like complete), with an attachment carrying the attribution", async (format) => {
    const res = await get(format);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="unpriced-/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.text();
    if (format === "koinx") expect(decodeURIComponent(res.headers.get("content-disposition")!)).toContain(ATTRIBUTION);
    else expect(body).toContain(ATTRIBUTION);
    expect(body).toContain(`swap-${scanId}`);
  });

  it("JSON validates, keeps the coverage and dead records, and carries no liquidity series", async () => {
    const body = await (await get("json", "?fiat=usd")).text();
    const json = exportJsonSchema.parse(JSON.parse(body));
    expect(json.history_coverage).toEqual({ status: "truncated", reason: "tx_cap" });
    expect(json.dead_records).toHaveLength(1);
    // The series itself never leaves the database; only the fact name and its receipt ids do.
    expect(body).not.toContain("liquiditySeries");
    expect(body).not.toContain("volumeUsd");
    expect(json.dead_records[0]!.factReceipts.liquidity_series).toHaveLength(1);
    // M3-09: only the derived values: the stored price, its source, and held (2.955673) × $0.25 at the last trade.
    expect(json.dead_records[0]).toMatchObject({
      lastTradePriceUsd: "0.25", lastTradePriceSource: "day_close", valueAtLastTradeUsd: "0.73891825", valueAtLastTradeFiat: "0.73891825", valueAtLastTradeFx: "ok",
    });
    expect(json.attribution).toBe("Data by CoinGecko API");
    const legs = json.events.flatMap((e) => e.legs);
    expect(legs).toHaveLength(4);
    expect(legs.find((l) => l.reason === "no_market")).toMatchObject({ usdUnitPrice: null, usdValue: null, receiptLink: null });
    expect(legs.find((l) => l.n === 0 && l.tier === "own_fill")?.receiptLink).toMatch(new RegExp(`^${ORIGIN}/scan/${scanId}\\?receipt=\\d+$`));
  });

  it("Awaken excludes the spam event; the generic CSV keeps it with its reason", async () => {
    expect(await (await get("awaken")).text()).not.toContain(`spam-${scanId}`);
    expect(await (await get("generic-csv")).text()).toMatch(/spam_excluded/);
  });

  it("KoinX in EUR with no stored EUR rate writes 0 (KoinX looks the price up), never an invented value", async () => {
    const res = await get("koinx", "?fiat=eur");
    expect(decodeURIComponent(res.headers.get("content-disposition")!)).toContain("-EUR");
    const row = (await res.text()).split("\r\n")[1]!.split(",");
    expect([row[5], row[8]]).toEqual(["0", "0"]);
  });

  it("errors use the { code, message } shape", async () => {
    const unknownScan = await handler(newScanId(), "awaken", new URL(`${ORIGIN}/x`));
    expect(unknownScan.status).toBe(404);
    expect(await unknownScan.json()).toMatchObject({ code: "not_found", message: expect.any(String) });
    const badFormat = await get("pdf");
    expect(badFormat.status).toBe(404);
    expect((await badFormat.json()).code).toBe("not_found");
    const badFiat = await get("generic-csv", "?fiat=xyz");
    expect(badFiat.status).toBe(400);
    expect((await badFiat.json()).code).toBe("unsupported_fiat");
    const badQuery = await get("json", "?x=1");
    expect(badQuery.status).toBe(400);
  });
});
