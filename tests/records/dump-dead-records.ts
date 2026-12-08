// M3-02: writes tests/fixtures/records/dead-records.json, the `dead_records` rows and their receipts as M3-01's recording
// step stores them, replayed from the recorded CoinGecko responses (tests/fixtures/coingecko/records; no key, no network).
// The dead-token list and record components are tested against these rows. Re-run after a change to the recording step:
//
//   DATABASE_URL=postgres://postgres:postgres@localhost:5432/unpriced pnpm tsx tests/records/dump-dead-records.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { getReceipts, listDeadRecords } from "@/adapters/db";
import { getDb } from "@/db/client";
import { runRecording } from "@/workflows/record";
import { scanReplayFetch } from "../helpers/coingecko-scan-replay";
import { isLocalPostgres } from "../helpers/local-db";
import { FIXTURES, log, MINTS, RECORDED_AT, replayMarket, scanWithMints, scratchDb } from "./helpers";

const OUT = "tests/fixtures/records/dead-records.json";
const base = process.env.DATABASE_URL ?? "";
if (!isLocalPostgres(base)) throw new Error("DATABASE_URL must be a local Postgres");

const { admin, probe } = await scratchDb("unpriced_m302_dump", base);
try {
  const id = await scanWithMints(getDb(), Object.values(MINTS));
  const replay = scanReplayFetch(FIXTURES);
  await runRecording({ db: getDb(), market: replayMarket(getDb(), id, replay.fetch), log, now: () => RECORDED_AT, concurrency: 1 }, id);
  if (replay.misses.length > 0) throw new Error(`unrecorded requests: ${replay.misses.join(", ")}`);
  const rows = await listDeadRecords(getDb(), id);
  const receipts = await getReceipts(getDb(), [...new Set(rows.flatMap((r) => r.receiptIds))].sort((a, b) => a - b));
  mkdirSync("tests/fixtures/records", { recursive: true });
  // Scan id and creation time are replaced by fixed values: the rows are compared across runs.
  const stable = rows.map((r) => ({ ...r, scanId: "fixture-scan", createdAt: RECORDED_AT }));
  writeFileSync(OUT, `${JSON.stringify({ recordedAt: RECORDED_AT, source: `tests/fixtures/coingecko/${FIXTURES}`, rows: stable, receipts }, null, 2)}\n`);
  console.log(`${OUT}: ${rows.length} rows, ${receipts.length} receipts`);
} finally {
  // The scratch database stays until a later run prunes it (createScratch); the app pool still holds a connection to it.
  await probe.end();
  await admin.end();
  process.exit(0);
}
