/**
 * M2-07: records the CoinGecko FX responses the events API's background load asks for when the replayed
 * pump.fun-trader scan (M2-06 recordings) is read in INR and BRL, so `tests/e2e/fix-list.spec.ts` can switch
 * currency with no key and no network. The history is read from the recorded Helius pages and priced from the
 * recorded price-scan responses (no live call); only the FX load (`/coins/solana/market_chart/range`, usd +
 * fiat per window) goes to live CoinGecko through the real adapter, with a recording `fetch`. Every call is
 * logged at call time to docs/recon/coingecko-calls.jsonl. A local Postgres only.
 *
 *   DATABASE_URL=postgres://postgres:postgres@localhost:5532/unpriced \
 *     pnpm tsx --env-file=.env scripts/spikes/record-fx-scan.ts
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { fxGapRange, insertScan } from "@/adapters/db";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createFxLoader } from "@/adapters/coingecko/fx-loader";
import { createHeliusClient } from "@/adapters/helius/client";
import { createLogger } from "@/adapters/logging/logger";
import { floorHour } from "@/core/pricing/fx";
import { newScanId } from "@/core/scans/ids";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { runPriceChunk } from "@/workflows/price";
import { runReadChunk } from "@/workflows/read-history";
import { scanReplayFetch } from "../../tests/helpers/coingecko-scan-replay";
import { replayFetch, WALLET_SCRIPTS } from "../../tests/helpers/helius-replay";

// The gitignored spend log under docs/recon/, resolved from this file (the repo root is ../../).
const SPEND_LOG = fileURLToPath(new URL("../../docs/recon/coingecko-calls.jsonl", import.meta.url));
const LABEL = "pumpfun-trader";
const PRICE_DIR = "price-scan-3v1tqulu";
const OUT_DIR = "fx-scan-3v1tqulu";
const FIATS = ["inr", "brl"] as const;
const wallet = WALLET_SCRIPTS[LABEL]!;
const base = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1)[:/]/.test(base)) throw new Error("DATABASE_URL must be a local Postgres");

const DB = "unpriced_record_m207";
const admin = new Pool({ connectionString: base, max: 1 });
await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DB}`);
const url = new URL(base);
url.pathname = `/${DB}`;
process.env.DATABASE_URL = url.toString();
const pool = new Pool({ connectionString: url.toString(), max: 2 });
await migrate(drizzle({ client: pool, schema }), { migrationsFolder: "drizzle" });

const out = join("tests/fixtures/coingecko", OUT_DIR);
mkdirSync(out, { recursive: true });
type Params = Record<string, string | number | boolean>;
const manifest: { file: string; path: string; params: Params; recordedAt: string; status: number; credits: null; note: string }[] = [];
let n = 0;
const recordingFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const reqUrl = new URL(input instanceof Request ? input.url : String(input));
  const started = Date.now();
  const res = await fetch(input, init);
  const body = await res.text();
  const path = reqUrl.pathname.replace(/^\/api\/v3/, "");
  const vs = reqUrl.searchParams.get("vs_currency") ?? "x";
  appendFileSync(SPEND_LOG, `${JSON.stringify({ at: new Date().toISOString(), label: `fx replay recording (M2-07) ${path} ${vs}`, status: res.status, ms: Date.now() - started })}\n`);
  n += 1;
  const file = `market-chart-${vs}-${String(n).padStart(3, "0")}.json`;
  writeFileSync(join(out, file), body);
  manifest.push({ file, path, params: Object.fromEntries(reqUrl.searchParams), recordedAt: new Date().toISOString(), status: res.status, credits: null, note: "M2-07 fx load replay recording" });
  return new Response(body, { status: res.status, headers: res.headers });
}) as typeof fetch;

const log = createLogger({ level: "info" });
const db = getDb();
const scanId = newScanId();
await insertScan(db, { id: scanId, wallet: wallet.address, status: "pricing" });
const helius = createHeliusClient({ rpcUrl: "https://mainnet.helius-rpc.com/?api-key=replay", fetch: replayFetch(wallet.script).fetch });
while (!(await runReadChunk({ db, client: helius, log, maxTransactions: 20_000 }, scanId, false)).done);
const replay = scanReplayFetch(PRICE_DIR);
const replayEnv = { ...coingeckoEnv({ ...process.env, COINGECKO_API_KEY: "replay", COINGECKO_BASE_URL: "http://replay.invalid/api/v3" }) };
const replayMarket = createCoingeckoMarket({ ...replayEnv, db, scanId, logger: log, fetch: replay.fetch });
for (let chunk = 1; chunk <= 10; chunk++) {
  const r = await runPriceChunk({ db, market: replayMarket, log, budgetMs: 600_000 }, scanId, false);
  if (r.done) break;
}
if (replay.misses.length > 0) throw new Error(`price replay missed ${replay.misses.length} requests`);

for (const fiat of FIATS) {
  const gap = await fxGapRange(db, scanId, fiat);
  if (!gap.from || !gap.to) throw new Error(`no priced legs for ${fiat}`);
  // As the events API starts it: one loader per fiat (a separate workflow run), no scanId (FX rows are global).
  const market = createCoingeckoMarket({ ...coingeckoEnv(process.env), db, logger: log, fetch: recordingFetch });
  const r = await createFxLoader({ market, db, logger: log }).ensureFx(fiat, floorHour(gap.from), floorHour(gap.to));
  console.log(JSON.stringify({ ...r, from: gap.from, to: gap.to }));
}
writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 1)}\n`);
console.log(JSON.stringify({ httpCalls: n }));
await pool.end();
await admin.end();
process.exit(0);
