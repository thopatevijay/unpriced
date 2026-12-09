/**
 * M3-01: records and proves the dead-market records.
 *
 *   fixtures <fixture-dir> <mint...>   runs the recording step live for these mints (one synthetic transfer per mint in
 *                                      a scratch database drives the mint list) and saves every CoinGecko response,
 *                                      through the real adapter, to tests/fixtures/coingecko/<fixture-dir>/ + manifest.
 *   candles <fixture-dir>              M3-09: re-runs the recording step over an existing set (same mints, same recording
 *                                      time), answering every request the set already holds from it and making only the
 *                                      missing ones live (the day OHLCV requests now carry `token=<mint>`). Saves those
 *                                      and drops the superseded ones from the manifest.
 *   live <wallet-label> <price-dir>    a real wallet end to end: history from the recorded Helius pages (0 credits),
 *                                      pricing replayed from tests/fixtures/coingecko/<price-dir> (counted on the scan's
 *                                      cap like live calls), then the recording step LIVE. Prints cg_calls vs the cap.
 *
 * Every live call is logged at call time to docs/recon/coingecko-calls.jsonl. The key travels in a header and is never
 * written. A local Postgres only (a fresh database `unpriced_record_m301`).
 *
 *   DATABASE_URL=postgres://postgres:postgres@localhost:5432/unpriced \
 *     pnpm tsx --env-file=.env scripts/spikes/record-dead-records.ts fixtures records <mint...>
 */
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { insertScan, listDeadRecords, upsertEvents, upsertLegs } from "@/adapters/db";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createHeliusClient } from "@/adapters/helius/client";
import { createLogger } from "@/adapters/logging/logger";
import { newScanId } from "@/core/scans/ids";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { runPriceChunk } from "@/workflows/price";
import { runReadChunk } from "@/workflows/read-history";
import { runRecording } from "@/workflows/record";
import { scanReplayFetch } from "../../tests/helpers/coingecko-scan-replay";
import { replayFetch, WALLET_SCRIPTS } from "../../tests/helpers/helius-replay";

// The gitignored spend log under docs/recon/, resolved from this file (the repo root is ../../).
const SPEND_LOG = fileURLToPath(new URL("../../docs/recon/coingecko-calls.jsonl", import.meta.url));
const [mode, arg, ...rest] = process.argv.slice(2);
if ((mode !== "fixtures" && mode !== "live" && mode !== "candles") || !arg) {
  throw new Error("usage: record-dead-records.ts fixtures <dir> <mint...> | candles <dir> | live <wallet-label> <price-dir>");
}
const base = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1)[:/]/.test(base)) throw new Error("DATABASE_URL must be a local Postgres");

// RECORD_DB / SPEND_TAG let a later ticket reuse the live mode with its own database and spend label (M3-02).
const DB = process.env.RECORD_DB ?? "unpriced_record_m301";
if (!/^[a-z0-9_]+$/.test(DB)) throw new Error("RECORD_DB must be a plain database name");
const TAG = process.env.SPEND_TAG ?? "M3-01";
const admin = new Pool({ connectionString: base, max: 1 });
await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DB}`);
const url = new URL(base);
url.pathname = `/${DB}`;
process.env.DATABASE_URL = url.toString();
const pool = new Pool({ connectionString: url.toString(), max: 2 });
await migrate(drizzle({ client: pool, schema }), { migrationsFolder: "drizzle" });

type Params = Record<string, string | number | boolean>;
type Entry = { file: string; path: string; params: Params; recordedAt: string; status: number; credits: null; note: string };
const manifest: Entry[] = [];
let live = 0;
const kindOf = (path: string): string =>
  path.includes("/tokens/multi/") ? "tokens-multi"
  : path.endsWith("/info") ? "token-info"
  : path.endsWith("/pools") ? "token-pools"
  : path.includes("/ohlcv/") ? "pool-ohlcv-day"
  : path.endsWith("/trades/range") ? "pool-trades"
  : path.includes("/pools/") ? "pool"
  : "other";
const typed = (q: URLSearchParams): Params =>
  Object.fromEntries([...q].map(([k, v]) => [k, ["limit", "before_timestamp"].includes(k) ? Number(v) : v === "true" || v === "false" ? v === "true" : v]));

/** Live fetch that logs each call at call time; with `out`, also saves the body and a manifest entry. */
function liveFetch(tag: string, out: string | null): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const reqUrl = new URL(input instanceof Request ? input.url : String(input));
    const path = reqUrl.pathname.replace(/^\/api\/v3/, "");
    const started = Date.now();
    const res = await fetch(input, init);
    const body = await res.text();
    live += 1;
    appendFileSync(SPEND_LOG, `${JSON.stringify({ at: new Date().toISOString(), label: `${tag} ${path.split("/").slice(0, 6).join("/")}`, status: res.status, ms: Date.now() - started })}\n`);
    if (out) {
      const file = `${kindOf(path)}-${String(live).padStart(3, "0")}.json`;
      writeFileSync(join(out, file), body);
      manifest.push({ file, path, params: typed(reqUrl.searchParams), recordedAt: new Date().toISOString(), status: res.status, credits: null, note: `${TAG} dead-market record recording` });
    }
    return new Response(body, { status: res.status, headers: res.headers });
  }) as typeof fetch;
}

const log = createLogger({ level: "info" });
const db = getDb();
const scanId = newScanId();
const config = coingeckoEnv(process.env);

async function syntheticScan(mints: readonly string[]): Promise<void> {
  await insertScan(db, { id: scanId, wallet: "11111111111111111111111111111111", status: "recording" });
  for (const [i, mint] of mints.entries()) {
    const [ev] = await upsertEvents(db, scanId, [{ signature: `m301-fixture-${i}`, ixIndex: 0, slot: 1, blockTime: new Date(0), kind: "transfer_in", notes: null }]);
    await upsertLegs(db, ev!.id, [{ n: 0, mint, rawAmount: "1", decimals: 0, direction: "in", uiMultiplier: null, role: "trade" }]);
  }
}

if (mode === "fixtures") {
  const out = join("tests/fixtures/coingecko", arg);
  mkdirSync(out, { recursive: true });
  await syntheticScan(rest);
  const market = createCoingeckoMarket({ ...config, db, scanId, logger: log, fetch: liveFetch(`${TAG} record fixtures`, out) });
  const result = await runRecording({ db, market, log, concurrency: 1 }, scanId);
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 1)}\n`);
  console.log(JSON.stringify({ result, liveCalls: live }));
} else if (mode === "candles") {
  const out = join("tests/fixtures/coingecko", arg);
  const old = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as Entry[];
  const multi = old.find((e) => e.path.includes("/tokens/multi/"));
  if (!multi) throw new Error("candles: the set has no tokens/multi recording");
  await syntheticScan(multi.path.split("/").pop()!.split(","));
  const replay = scanReplayFetch(arg);
  const record = liveFetch(`${TAG} record fixtures`, out);
  // Recorded answers first; a request the set does not hold goes live (and is saved).
  const hybrid = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const misses = replay.misses.length;
    const res = await replay.fetch(input, init);
    return replay.misses.length === misses ? res : record(input, init);
  }) as typeof fetch;
  const market = createCoingeckoMarket({ ...config, db, scanId, logger: log, fetch: hybrid });
  const recordedAt = new Date(old[0]!.recordedAt);
  const result = await runRecording({ db, market, log, now: () => recordedAt, concurrency: 1 }, scanId);
  // The base-side day OHLCV recordings are superseded; the rest keep their order (the set's recording time is the first).
  const stale = old.filter((e) => e.path.includes("/ohlcv/") && e.params.token === undefined);
  for (const e of stale) rmSync(join(out, e.file));
  const next = [...old.filter((e) => !stale.includes(e)), ...manifest];
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(next, null, 1)}\n`);
  console.log(JSON.stringify({ result, liveCalls: live, replayed: replay.calls.length - replay.misses.length, dropped: stale.map((e) => e.file) }));
} else {
  const wallet = WALLET_SCRIPTS[arg];
  const priceDir = rest[0];
  if (!wallet || !priceDir) throw new Error("live: unknown wallet label or missing price fixture dir");
  await insertScan(db, { id: scanId, wallet: wallet.address, status: "pricing" });
  const helius = createHeliusClient({ rpcUrl: "https://mainnet.helius-rpc.com/?api-key=replay", fetch: replayFetch(wallet.script).fetch });
  while (!(await runReadChunk({ db, client: helius, log, maxTransactions: 20_000 }, scanId, false)).done);
  const replay = scanReplayFetch(priceDir);
  const priced = createCoingeckoMarket({ ...config, db, scanId, logger: log, fetch: replay.fetch });
  while (!(await runPriceChunk({ db, market: priced, log, budgetMs: 600_000 }, scanId, false)).done);
  await pool.query("UPDATE scans SET status = 'recording' WHERE id = $1", [scanId]);
  const market = createCoingeckoMarket({ ...config, db, scanId, logger: log, fetch: liveFetch(`${TAG} live recording run`, null) });
  const result = await runRecording({ db, market, log }, scanId);
  await pool.query("UPDATE scans SET status = $2 WHERE id = $1", [scanId, result.status]);
  const { rows } = await pool.query<{ cg_calls: number }>("SELECT cg_calls FROM scans WHERE id = $1", [scanId]);
  const records = (await listDeadRecords(db, scanId)).map((r) => ({ mint: r.mint, deadRule: r.deadRule, lastTradeAt: r.lastTradeAt, reserveUsdNow: r.reserveUsdNow, coverage: r.recordCoverage }));
  console.log(JSON.stringify({ scanId, wallet: arg, result, pricingReplayCalls: replay.calls.length, pricingMisses: replay.misses.length, recordingLiveCalls: live, scanCgCalls: rows[0]?.cg_calls, cap: config.maxCallsPerScan, records }, null, 1));
}
await pool.end();
await admin.end();
process.exit(0);
