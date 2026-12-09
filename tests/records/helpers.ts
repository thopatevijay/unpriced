// Shared set-up for the M3-01 record tests: a scratch Postgres database, a scan whose legs name the recorded mints,
// and the CoinGecko adapter replaying tests/fixtures/coingecko/records (real SDK, transport, zod, receipts; no key).
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { insertScan, upsertEvents, upsertLegs, type AnyDb } from "@/adapters/db";
import { createBreaker } from "@/adapters/coingecko/breaker";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createLogger } from "@/adapters/logging/logger";
import type { MarketData } from "@/core/market/port";
import { newScanId } from "@/core/scans/ids";
import type { ScanStatus } from "@/core/scans/types";
import * as schema from "@/db/schema";
import { hasCgFixtures } from "../helpers/cg-fixtures";
import { createScratch } from "../helpers/local-db";

export const FIXTURES = "records";
export const MINTS = {
  dinger: "6dY1p8rDdpUxuPvVHXg2WcASSPRAuVmJs1W6hma4pump",
  gaza: "EyN71efD7oUEFMGh48u8PGNAF5fTMgP4Mpb41iHWpump",
  solc: "Bx1fDtvTN6NvE4kjdPHQXtmGSg582bZx9fGy4DQNMmAT",
  thad: "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1",
  wif: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
} as const;
export const SOL = "So11111111111111111111111111111111111111112";
export const SENTINEL_KEY = "m301-sentinel-key-not-real";
export const log = createLogger({ level: "silent" });

/**
 * The time the fixtures were recorded: the rule is evaluated at it, as it was live. Invalid in the public snapshot,
 * which has no recordings (ADR 0016): every suite that uses it is skipped there; `scratchDb` users still run.
 */
export const RECORDED_AT = hasCgFixtures
  ? new Date(
      (JSON.parse(readFileSync(`tests/fixtures/coingecko/${FIXTURES}/manifest.json`, "utf8")) as { recordedAt: string }[])[0]!.recordedAt,
    )
  : new Date(Number.NaN);

/** A fresh, migrated per-run database `<base>_<time>_<hex>` (BL-01 7477073734). */
export async function scratchDb(base: string, baseUrl: string): Promise<{ admin: Pool; probe: Pool }> {
  const { url, admin } = await createScratch(baseUrl, base);
  process.env.DATABASE_URL = url;
  const probe = new Pool({ connectionString: url, max: 2 });
  await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
  return { admin, probe };
}

/** A scan in `recording` whose events move each mint once (plus SOL and a spam token, which get no record). */
export async function scanWithMints(db: AnyDb, mints: readonly string[], status: ScanStatus = "recording"): Promise<string> {
  const id = newScanId();
  await insertScan(db, { id, wallet: "11111111111111111111111111111111", status });
  const all = [...mints, SOL, "Spam111111111111111111111111111111111111111"];
  for (const [i, mint] of all.entries()) {
    const kind = mint.startsWith("Spam") ? "spam" : "transfer_in";
    const [ev] = await upsertEvents(db, id, [{ signature: `m301-${i}`, ixIndex: 0, slot: 1, blockTime: new Date(0), kind, notes: null }]);
    await upsertLegs(db, ev!.id, [{ n: 0, mint, rawAmount: "1", decimals: 0, direction: "in", uiMultiplier: null, role: "trade" }]);
  }
  return id;
}

export function replayMarket(db: AnyDb, scanId: string, fetch: typeof globalThis.fetch, timeoutMs?: number): MarketData {
  return createCoingeckoMarket({
    apiKey: SENTINEL_KEY,
    db,
    scanId,
    logger: log,
    fetch,
    breaker: createBreaker(),
    sleep: async () => {},
    maxAttempts: 2,
    ...(timeoutMs ? { timeoutMs } : {}),
  });
}
