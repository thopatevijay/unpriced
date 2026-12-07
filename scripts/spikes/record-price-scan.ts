/**
 * M2-06: records the CoinGecko responses the price step asks for when it prices one recorded M0-03 wallet, so
 * `tests/integration/price-step.test.ts` can replay the step end to end with no key. The history is read from
 * the recorded Helius pages (no Helius call); the price step then runs against live CoinGecko through the real
 * adapter, with a recording `fetch`. Every call is logged at call time to docs/recon/coingecko-calls.jsonl.
 * Bodies land in tests/fixtures/coingecko/<dir>/ with a manifest (path + query, never the key: it travels
 * in a header). A local Postgres only (a fresh database `unpriced_record_m206`).
 *
 *   DATABASE_URL=postgres://postgres:postgres@localhost:5532/unpriced \
 *     pnpm tsx --env-file=.env scripts/spikes/record-price-scan.ts <wallet-label> <fixture-dir>
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { insertScan } from "@/adapters/db";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createHeliusClient } from "@/adapters/helius/client";
import { createLogger } from "@/adapters/logging/logger";
import { newScanId } from "@/core/scans/ids";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { runPriceChunk } from "@/workflows/price";
import { runReadChunk } from "@/workflows/read-history";
import { replayFetch, WALLET_SCRIPTS } from "../../tests/helpers/helius-replay";

const SPEND_LOG = "~/hackathons/unpriced/docs/recon/coingecko-calls.jsonl";
const [label, dir] = process.argv.slice(2);
const wallet = label ? WALLET_SCRIPTS[label] : undefined;
if (!wallet || !dir) throw new Error("usage: record-price-scan.ts <wallet-label> <fixture-dir>");
const base = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1)[:/]/.test(base)) throw new Error("DATABASE_URL must be a local Postgres");

const DB = "unpriced_record_m206";
const admin = new Pool({ connectionString: base, max: 1 });
await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DB}`);
const url = new URL(base);
url.pathname = `/${DB}`;
process.env.DATABASE_URL = url.toString();
const pool = new Pool({ connectionString: url.toString(), max: 2 });
await migrate(drizzle({ client: pool, schema }), { migrationsFolder: "drizzle" });

const out = join("tests/fixtures/coingecko", dir);
mkdirSync(out, { recursive: true });
type Params = Record<string, string | number | boolean>;
const manifest: { file: string; path: string; params: Params; recordedAt: string; status: number; credits: null; note: string }[] = [];
let n = 0;
const kindOf = (path: string): string =>
  path.includes("/wallets/") ? "wallet-trades"
  : path.endsWith("/trades/range") ? "pool-trades"
  : path.includes("/ohlcv/") ? "ohlcv"
  : path.endsWith("/pools") ? "token-pools"
  : path.includes("/token_price/") ? "token-price"
  : "other";
// The manifest keeps numbers and booleans typed, like the other CoinGecko manifests.
const typed = (q: URLSearchParams): Params =>
  Object.fromEntries([...q].map(([k, v]) => [k, ["limit", "per_page", "before_timestamp"].includes(k) ? Number(v) : v === "true" || v === "false" ? v === "true" : v]));
const recordingFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const reqUrl = new URL(input instanceof Request ? input.url : String(input));
  const started = Date.now();
  const res = await fetch(input, init);
  const body = await res.text();
  const path = reqUrl.pathname.replace(/^\/api\/v3/, "");
  appendFileSync(SPEND_LOG, `${JSON.stringify({ at: new Date().toISOString(), label: `price step replay recording (M2-06) ${path.split("/").slice(0, 6).join("/")}`, status: res.status, ms: Date.now() - started })}\n`);
  n += 1;
  const file = `${kindOf(path)}-${String(n).padStart(3, "0")}.json`;
  writeFileSync(join(out, file), body);
  manifest.push({ file, path, params: typed(reqUrl.searchParams), recordedAt: new Date().toISOString(), status: res.status, credits: null, note: "M2-06 price step replay recording" });
  return new Response(body, { status: res.status, headers: res.headers });
}) as typeof fetch;

const log = createLogger({ level: "info" });
const db = getDb();
const scanId = newScanId();
await insertScan(db, { id: scanId, wallet: wallet.address, status: "pricing" });
const helius = createHeliusClient({ rpcUrl: "https://mainnet.helius-rpc.com/?api-key=replay", fetch: replayFetch(wallet.script).fetch });
while (!(await runReadChunk({ db, client: helius, log, maxTransactions: 20_000 }, scanId, false)).done);
const market = createCoingeckoMarket({ ...coingeckoEnv(process.env), db, scanId, logger: log, fetch: recordingFetch });
const started = Date.now();
for (let chunk = 1; chunk <= 10; chunk++) {
  const r = await runPriceChunk({ db, market, log, budgetMs: 600_000 }, scanId, false);
  console.log(JSON.stringify({ chunk, ...r }));
  if (r.done) break;
}
writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 1)}\n`);
const { rows } = await pool.query<{ cg_calls: number; legs_priced: number; pricing_coverage: unknown }>("SELECT cg_calls, legs_priced, pricing_coverage FROM scans WHERE id = $1", [scanId]);
console.log(JSON.stringify({ wallet: label, ms: Date.now() - started, httpCalls: n, ...rows[0] }, null, 1));
await pool.end();
await admin.end();
process.exit(0);
