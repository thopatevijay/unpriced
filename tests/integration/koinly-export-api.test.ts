// M3-03: GET /api/scans/:id/exports/koinly-custom-prices against a real Postgres (adapter + handler) on a `partial`
// scan (M3-01: a recording request failed after pricing), which exports like a complete one. Skips unless
// TEST_DATABASE_URL / DATABASE_URL_UNPOOLED is local; refuses any non-local host.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertPriceAssignments, insertScan, upsertEvents, upsertLegs, upsertReceipt } from "@/adapters/db";
import { createKoinlyExportHandler } from "@/app/api/scans/koinly-export";
import type { Leg } from "@/core/ledger/types";
import { SOL_MINT } from "@/core/pricing/reference-assets";
import { koinlyIndexResponseSchema } from "@/core/scans/api-schemas";
import { newScanId } from "@/core/scans/ids";
import * as schema from "@/db/schema";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url, isLocal } = resolveLocalDb();
const MINT = "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4";
/** Base58-shaped signatures, so the Solscan link is built (a priced leg always gets a link). */
const SIG_A = `5${"K".repeat(86)}A`;
const SIG_B = `5${"K".repeat(86)}B`;
const ORIGIN = "http://localhost:3200";

const leg = (n: number, mint: string, rawAmount: string, decimals: number, direction: Leg["direction"]): Leg => ({
  n, mint, rawAmount, decimals, direction, role: "trade", uiMultiplier: null,
});

describe.skipIf(!isLocal)("Koinly Custom Prices API (M3-03)", () => {
  let pool: Pool;
  let admin: Pool | undefined;
  let db: NodePgDatabase<typeof schema>;
  let scanId: string;
  let handler: ReturnType<typeof createKoinlyExportHandler>;
  const get = (id: string, query = "") => handler(id, new URL(`${ORIGIN}/api/scans/${id}/exports/koinly-custom-prices${query}`));

  beforeAll(async () => {
    const scratch = await createScratch(url, "unpriced_koinly_export_api_test");
    admin = scratch.admin;
    pool = new Pool({ connectionString: scratch.url, max: 2 });
    db = drizzle({ client: pool, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    scanId = newScanId();
    await insertScan(db, { id: scanId, wallet: "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk", historyCoverage: "complete", status: "partial" });
    const [a, b] = await upsertEvents(db, scanId, [
      { signature: SIG_A, ixIndex: 0, slot: 1, blockTime: new Date("2024-03-05T05:03:46Z"), kind: "swap", notes: null },
      { signature: SIG_B, ixIndex: 0, slot: 1, blockTime: new Date("2024-03-05T05:03:46Z"), kind: "swap", notes: null },
    ]);
    const legsA = await upsertLegs(db, a!.id, [leg(0, MINT, "2000000", 6, "in"), leg(1, SOL_MINT, "55000000", 9, "out")]);
    const legsB = await upsertLegs(db, b!.id, [leg(0, MINT, "1000000", 6, "out")]);
    const receiptId = await upsertReceipt(db, {
      endpoint: "/onchain/networks/solana/tokens/x/trades", params: { scan: scanId }, fetchedAt: new Date(), responseSha256: "c".repeat(64),
      pool: null, dex: null, block: null, candleTs: null, liquidityUsd: null, publicLinks: [],
    });
    await insertPriceAssignments(db, [
      { legId: legsA[0]!, tier: "own_fill", usdUnitPrice: "2.5", receiptId, reason: null },
      { legId: legsA[1]!, tier: "own_fill", usdUnitPrice: "129.7", receiptId, reason: null },
      { legId: legsB[0]!, tier: "candle", usdUnitPrice: "2.75", receiptId, reason: null },
    ]);
    handler = createKoinlyExportHandler(() => db);
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.end();
  });

  it("the index answers 200 on a partial scan, SOL left out, value at stake exact", async () => {
    const res = await get(scanId);
    expect(res.status).toBe(200);
    const body = koinlyIndexResponseSchema.parse(await res.json());
    expect(body.tokens).toEqual([{ mint: MINT, symbol: null, rows: 2, valueUsd: "7.75", needsReview: 0, fileName: "unpriced-token-27G8MtK7.csv" }]);
  });

  it("the token CSV: same-second rows at different rates are one second apart, each with its Solscan link", async () => {
    const res = await get(scanId, `?mint=${MINT}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="unpriced-token-27G8MtK7.csv"');
    expect(await res.text()).toBe(
      "Date,Rate,Source\n" +
        `2024-03-05 05:03:46,2.5,Data by CoinGecko API · own_fill · https://solscan.io/tx/${SIG_A}\n` +
        `2024-03-05 05:03:47,2.75,Data by CoinGecko API · candle · https://solscan.io/tx/${SIG_B}\n`,
    );
  });

  it("errors use the { code, message } shape", async () => {
    expect(await (await get(newScanId())).json()).toEqual({ code: "not_found", message: "No scan with that id." });
    expect((await get(scanId, `?mint=${SOL_MINT}`)).status).toBe(404);
    expect((await get(scanId, "?mint=nope")).status).toBe(400);
  });
});
