// M4-04 retention: GET /api/cron/retention deletes scans past `expires_at` with every row that belongs to them, keeps
// live scans, the shared caches and every receipt something alive still cites, and refuses any caller without
// `Authorization: Bearer $CRON_SECRET`. Runs against a LOCAL Postgres in its own database (VITEST_REQUIRE_DB=1 makes
// a missing one fail instead of skip). Rows are inserted with SQL: the cron reads tables, not the scan pipeline.
import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteExpiredScans } from "@/adapters/db/retention";
import { GET } from "@/app/api/cron/retention/route";
import { RETENTION_EXEMPT_EXPIRES_AT } from "@/core/scans/demo";
import { newScanId } from "@/core/scans/ids";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
/** Scratch database base name: each run gets its own `unpriced_m404_retention_<time>_<hex>` (createScratch). */
const TEST_DB = "unpriced_m404_retention";
const SECRET = `m404-${randomBytes(16).toString("hex")}`;
const PAST = "2026-10-01T00:00:00Z";
const FUTURE = "2027-01-30T00:00:00Z";
const WALLET_OLD = "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1";
const WALLET_LIVE = "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY";
const MINT = "5EAsWQaw1NeWxYVoxb4fVf8hGB1Z5qXGbnn3Lpump";

let probe: Pool;

const q = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await probe.query<T>(text, params)).rows;
const count = async (table: string, where = "TRUE", params: unknown[] = []): Promise<number> =>
  (await q<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, params))[0]!.n;

async function receipt(endpoint: string): Promise<number> {
  const [row] = await q<{ id: number }>(
    `INSERT INTO receipts (endpoint, params, fetched_at, response_sha256) VALUES ($1, '{}', now(), $2) RETURNING id::int`,
    [endpoint, randomBytes(32).toString("hex")],
  );
  return row!.id;
}

async function scan(wallet: string, expiresAt: string): Promise<string> {
  const id = newScanId();
  await q(`INSERT INTO scans (id, wallet, status, expires_at) VALUES ($1, $2, 'complete', $3)`, [id, wallet, expiresAt]);
  return id;
}

/** One event with one leg priced by `receiptId`, its receipt detail citing `detailIds`. Returns the leg id. */
async function pricedLeg(scanId: string, receiptId: number, detailIds: number[]): Promise<number> {
  const [e] = await q<{ id: number }>(
    `INSERT INTO events (scan_id, signature, ix_index, slot, block_time, kind) VALUES ($1, $2, 0, 1, now(), 'swap') RETURNING id::int`,
    [scanId, randomBytes(32).toString("hex")],
  );
  const [l] = await q<{ id: number }>(
    `INSERT INTO legs (event_id, n, mint, raw_amount, decimals, direction, role) VALUES ($1, 0, $2, '1000', 6, 'in', 'trade') RETURNING id::int`,
    [e!.id, MINT],
  );
  await q(
    `INSERT INTO price_assignments (leg_id, usd_unit_price, tier, receipt_id, receipt_detail) VALUES ($1, '1.5', 'own_fill', $2, $3)`,
    [l!.id, receiptId, JSON.stringify({ source: "wallet_trades", receiptIds: detailIds, nested: { receiptId: detailIds[0] } })],
  );
  return l!.id;
}

async function marketRequest(scanId: string, receiptIds: number[]): Promise<void> {
  await q(`INSERT INTO scan_market_requests (scan_id, key, kind, ok, result) VALUES ($1, $2, 'wallet_trades', true, $3)`, [
    scanId,
    `wt:${randomBytes(4).toString("hex")}`,
    JSON.stringify({ trades: receiptIds.map((receiptId) => ({ receiptId })) }),
  ]);
}

async function deadRecord(scanId: string, factReceipts: Record<string, number[]>): Promise<void> {
  const all = [...new Set(Object.values(factReceipts).flat())];
  await q(`INSERT INTO dead_records (scan_id, mint, receipt_ids, fact_receipts) VALUES ($1, $2, $3, $4)`, [
    scanId,
    MINT,
    JSON.stringify(all),
    JSON.stringify(factReceipts),
  ]);
}

const cron = (authorization?: string) =>
  GET(new Request("http://localhost/api/cron/retention", { headers: authorization === undefined ? {} : { authorization } }));

describe.skipIf(!isLocal)("retention cron (M4-04)", () => {
  let admin: Pool;

  beforeAll(async () => {
    const scratch = await createScratch(baseUrl, TEST_DB);
    admin = scratch.admin;
    const url = scratch.url;
    process.env.DATABASE_URL = url;
    process.env.CRON_SECRET = SECRET;
    probe = new Pool({ connectionString: url, max: 2 });
    await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    // The scratch database stays (getDb()'s pool is still open in this worker); a later run prunes it.
    delete process.env.CRON_SECRET;
    await probe?.end();
    await admin?.end();
  });

  beforeEach(async () => {
    await q("TRUNCATE scans, receipts, fx_hourly, ohlc_cache, ohlc_cache_windows, trade_price_cache CASCADE");
  });

  it.each([
    ["no header", undefined],
    ["an empty bearer", "Bearer "],
    ["a wrong secret", "Bearer not-the-secret"],
    ["the secret without the scheme", SECRET],
    ["a basic scheme", `Basic ${SECRET}`],
  ])("refuses %s with 401 and deletes nothing", async (_label, header) => {
    const id = await scan(WALLET_OLD, PAST);
    const res = await cron(header);
    expect(res.status).toBe(401);
    expect(await count("scans", "id = $1", [id])).toBe(1);
  });

  it("deletes the expired scan with all its rows; keeps the live scan, the caches and every receipt still cited", async () => {
    const own = await receipt("/onchain/networks/solana/pools/p1/trades"); // only the old scan cites it
    const detailOnly = await receipt("/onchain/networks/solana/pools/p2/ohlcv/day"); // only in the old receipt detail
    const shared = await receipt("/onchain/networks/solana/pools/p3/trades"); // both scans' assignments
    const cached = await receipt("/onchain/networks/solana/pools/p4/trades/range"); // old scan + trade_price_cache
    const window = await receipt("/onchain/networks/solana/pools/p5/ohlcv/hour"); // ohlc_cache_windows only
    const deadOnly = await receipt("/onchain/networks/solana/tokens/m1/info"); // old dead record only
    const liveRequest = await receipt("/onchain/networks/solana/tokens/m2/pools"); // old + live market requests
    const oldWallet = await receipt(`/onchain/networks/solana/wallets/${WALLET_OLD}/trades`); // cited by nothing
    const liveWallet = await receipt(`/onchain/networks/solana/wallets/${WALLET_LIVE}/trades`); // cited by nothing

    const old = await scan(WALLET_OLD, PAST);
    const live = await scan(WALLET_LIVE, FUTURE);
    await pricedLeg(old, own, [own, detailOnly]);
    await pricedLeg(old, shared, [shared]);
    await pricedLeg(old, cached, [cached]);
    await pricedLeg(live, shared, [shared]);
    await marketRequest(old, [own, liveRequest]);
    await marketRequest(live, [liveRequest]);
    await deadRecord(old, { last_trade_at: [deadOnly], liquidity_series: [window] });
    await deadRecord(live, { reserve_usd_now: [shared] });
    await q(`INSERT INTO trade_price_cache (tx_signature, pool, block, receipt_id) VALUES ('sig1', 'p4', 1, $1)`, [cached]);
    await q(
      `INSERT INTO ohlc_cache_windows (pool, timeframe, before_ts, lim, candle_count, receipt_id, fetched_at) VALUES ('p5', 'hour', now(), 100, 0, $1, now())`,
      [window],
    );
    await q(`INSERT INTO ohlc_cache (pool, timeframe, ts, o, h, l, c, v) VALUES ('p5', 'hour', now(), 1, 1, 1, 1, 1)`);
    await q(`INSERT INTO fx_hourly (fiat, hour, usd_to_fiat, source_path, source_params) VALUES ('eur', now(), '0.9', '/x', '{}')`);
    await q(`INSERT INTO rate_buckets (key, tokens) VALUES ('ip:test', 5) ON CONFLICT DO NOTHING`);

    const res = await cron(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    const { slo, ...body } = (await res.json()) as Record<string, unknown>;
    // Counts only: no id, no wallet in what the cron returns (and logs). M4-08 adds the SLO counts under `slo`.
    expect(Object.values(body).every((v) => typeof v === "number")).toBe(true);
    expect(slo).toMatchObject({ eligible: expect.any(Number), breach: expect.any(Boolean) });
    expect(JSON.stringify(body)).not.toContain(old);
    expect(body).toMatchObject({ scans: 1, events: 3, legs: 3, priceAssignments: 3, marketRequests: 1, deadRecords: 1, receipts: 4 });

    // The expired scan and every child are gone.
    expect(await count("scans", "id = $1", [old])).toBe(0);
    expect(await count("events", "scan_id = $1", [old])).toBe(0);
    expect(await count("legs l JOIN events e ON e.id = l.event_id", "e.scan_id = $1", [old])).toBe(0);
    expect(await count("price_assignments")).toBe(1);
    expect(await count("scan_market_requests", "scan_id = $1", [old])).toBe(0);
    expect(await count("dead_records", "scan_id = $1", [old])).toBe(0);
    // The live scan is untouched.
    expect(await count("scans", "id = $1", [live])).toBe(1);
    expect(await count("events", "scan_id = $1", [live])).toBe(1);
    expect(await count("scan_market_requests", "scan_id = $1", [live])).toBe(1);
    expect(await count("dead_records", "scan_id = $1", [live])).toBe(1);
    // Receipts: only the ones nothing alive cites, plus the old wallet's own trades receipt.
    const left = new Set((await q<{ id: number }>("SELECT id::int FROM receipts")).map((r) => r.id));
    expect([...left].sort()).toEqual([shared, cached, window, liveRequest, liveWallet].sort());
    expect(left.has(own) || left.has(detailOnly) || left.has(deadOnly) || left.has(oldWallet)).toBe(false);
    // The shared caches and rate buckets are kept.
    expect(await count("trade_price_cache")).toBe(1);
    expect(await count("ohlc_cache_windows")).toBe(1);
    expect(await count("ohlc_cache")).toBe(1);
    expect(await count("fx_hourly")).toBe(1);
    expect(await count("rate_buckets", "key = 'ip:test'")).toBe(1);
  });

  it("keeps a wallet-trades receipt while another live scan of the same wallet exists", async () => {
    const r = await receipt(`/onchain/networks/solana/wallets/${WALLET_OLD}/trades`);
    await scan(WALLET_OLD, PAST);
    await scan(WALLET_OLD, FUTURE);
    expect((await (await cron(`Bearer ${SECRET}`)).json()) as object).toMatchObject({ scans: 1, receipts: 0 });
    expect(await count("receipts", "id = $1", [r])).toBe(1);
  });

  it("never deletes the demo scan: a retention_exempt scan survives, with a far-future or even a past expires_at", async () => {
    const demo = await scan(WALLET_LIVE, RETENTION_EXEMPT_EXPIRES_AT.toISOString());
    await q("UPDATE scans SET retention_exempt = true WHERE id = $1", [demo]);
    const exemptPast = await scan(WALLET_LIVE, PAST);
    await q("UPDATE scans SET retention_exempt = true WHERE id = $1", [exemptPast]);
    await pricedLeg(exemptPast, await receipt("/onchain/networks/solana/pools/p9/trades"), []);
    const old = await scan(WALLET_OLD, PAST);
    expect((await (await cron(`Bearer ${SECRET}`)).json()) as object).toMatchObject({ scans: 1 });
    expect((await q<{ id: string }>("SELECT id FROM scans ORDER BY id")).map((r) => r.id)).toEqual([demo, exemptPast].sort());
    expect(await count("scans", "id = $1", [old])).toBe(0);
    expect(await count("events", "scan_id = $1", [exemptPast])).toBe(1);
    expect(await count("receipts")).toBe(1);
  });

  it("works in batches until no expired scan is left, and leaves scans that expire later", async () => {
    for (let i = 0; i < 5; i++) await scan(WALLET_OLD, PAST);
    const live = await scan(WALLET_LIVE, FUTURE);
    const result = await deleteExpiredScans(getDb(), new Date(), { limit: 2 });
    expect(result.scans).toBe(5);
    expect(result.batches).toBe(3);
    expect((await q<{ id: string }>("SELECT id FROM scans")).map((r) => r.id)).toEqual([live]);
  });
});
