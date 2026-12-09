/**
 * M3-09: records the hourly INR rates (CoinGecko `/coins/solana/market_chart/range`, usd + inr, through the real adapter
 * and FX loader) for the window holding the last trades of the 2026 dead tokens of tests/fixtures/coingecko/records
 * (DINGER 6 Oct, SOLC 22 Nov, GAZA 30 Nov 2026), so the dead-token e2e can show a value at the last trade in INR with no
 * key and no network. THAD's 2024 last trade is left out on purpose: its hour has no rate, the FX-gap case. Every call
 * is logged at call time to docs/recon/coingecko-calls.jsonl. A local Postgres only (scratch database).
 *
 *   DATABASE_URL=postgres://postgres:postgres@localhost:5432/unpriced SPEND_TAG=M3-09 \
 *     pnpm tsx --env-file=.env scripts/spikes/record-dead-fx.ts
 *
 * BL-01 7482701452: with DEAD_FX_WINDOW=thad it records THAD's 2024 last-trade hour instead (2 calls, into
 * tests/fixtures/coingecko/fx-dead-thad): the window the dead pages' background load requests, replayed by the e2e.
 *
 * BL-01 7524241395: with DEAD_FX_WINDOW=series it records the INR hours at the start of each daily-series day of THAD
 * and DINGER (the records the e2e opens in INR), one loader per window as the record page's background loads run them
 * (into tests/fixtures/coingecko/fx-dead-series).
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createFxLoader } from "@/adapters/coingecko/fx-loader";
import { createLogger } from "@/adapters/logging/logger";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { DEAD_FX_SERIES_DIR, DEAD_FX_SERIES_MINTS, DEAD_FX_THAD_DIR, deadFxWindow, seriesFxWindowsOf, thadFxWindow } from "../../tests/helpers/dead-fx";

// The gitignored spend log under docs/recon/, resolved from this file (the repo root is ../../).
const SPEND_LOG = fileURLToPath(new URL("../../docs/recon/coingecko-calls.jsonl", import.meta.url));
const THAD = process.env.DEAD_FX_WINDOW === "thad";
const SERIES = process.env.DEAD_FX_WINDOW === "series";
const OUT_DIR = SERIES ? DEAD_FX_SERIES_DIR : THAD ? DEAD_FX_THAD_DIR : "fx-dead-records";
const TAG = process.env.SPEND_TAG ?? "M3-09";
const base = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1)[:/]/.test(base)) throw new Error("DATABASE_URL must be a local Postgres");

const DB = SERIES ? "unpriced_record_bl01_fx_series" : THAD ? "unpriced_record_bl01_fx_thad" : "unpriced_record_m309_fx";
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
const recordingFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const reqUrl = new URL(input instanceof Request ? input.url : String(input));
  const started = Date.now();
  const res = await fetch(input, init);
  const body = await res.text();
  const path = reqUrl.pathname.replace(/^\/api\/v3/, "");
  const vs = reqUrl.searchParams.get("vs_currency") ?? "x";
  appendFileSync(SPEND_LOG, `${JSON.stringify({ at: new Date().toISOString(), label: `${TAG} dead-record fx recording ${path} ${vs}`, status: res.status, ms: Date.now() - started })}\n`);
  const file = `market-chart-${vs}-${String(manifest.length + 1).padStart(3, "0")}.json`;
  writeFileSync(join(out, file), body);
  manifest.push({ file, path, params: Object.fromEntries(reqUrl.searchParams), recordedAt: new Date().toISOString(), status: res.status, credits: null, note: `${TAG} dead-record fx recording` });
  return new Response(body, { status: res.status, headers: res.headers });
}) as typeof fetch;

const log = createLogger({ level: "info" });
const windows = SERIES ? DEAD_FX_SERIES_MINTS.flatMap(seriesFxWindowsOf) : [THAD ? thadFxWindow() : deadFxWindow()];
// As the FX workflow builds it: no scanId (FX rows are global and count on no scan's cap); one loader per window.
const market = createCoingeckoMarket({ ...coingeckoEnv(process.env), db: getDb(), logger: log, fetch: recordingFetch });
const results = [];
for (const w of windows) results.push(await createFxLoader({ market, db: getDb(), logger: log }).ensureFx("inr", w.from, w.to));
writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 1)}\n`);
console.log(JSON.stringify({ windows, results, liveCalls: manifest.length }));
await pool.end();
await admin.end();
process.exit(0);
