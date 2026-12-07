// Keyless dead-market records for the a11y e2e (M3-06 → M3-02's screens): in the database named by DATABASE_URL, a
// scan whose legs move M3-01's recorded mints, then the REAL recording step with CoinGecko replayed from
// tests/fixtures/coingecko/records (the M3-01 records-replay set-up; no key, no network). The scan is marked complete.
// Prints one JSON line: { scanId, deadMint, mints, dead, misses }.
//   DATABASE_URL=postgres://…/unpriced_e2e_a11y pnpm exec tsx tests/helpers/seed-dead-records.ts
import { listDeadRecords } from "@/adapters/db";
import { getDb } from "@/db/client";
import { runRecording } from "@/workflows/record";
import { FIXTURES, log, MINTS, RECORDED_AT, replayMarket, scanWithMints } from "../records/helpers";
import { scanReplayFetch } from "./coingecko-scan-replay";
import { Pool } from "pg";

const db = getDb();
const scanId = await scanWithMints(db, Object.values(MINTS));
const replay = scanReplayFetch(FIXTURES);
const result = await runRecording({ db, market: replayMarket(db, scanId, replay.fetch), log, now: () => RECORDED_AT, concurrency: 1 }, scanId);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
await pool.query("UPDATE scans SET status = 'complete' WHERE id = $1", [scanId]);
await pool.end();
const dead = (await listDeadRecords(db, scanId)).filter((r) => r.deadRule !== null);
console.log(JSON.stringify({ scanId, deadMint: dead[0]?.mint ?? null, mints: result.mints, dead: result.dead, misses: replay.misses.length }));
process.exit(0);
