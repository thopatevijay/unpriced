// M4-07: `pnpm test:load`. The scan pipeline under 20 concurrent scans, keyless and offline:
//   1. starts the M4-06 replay server in-process (recorded CoinGecko and Helius responses; load knobs on) and the
//      real app against it (tests/e2e/start-app.ts: fresh `unpriced_e2e` database, `next dev`, no real key);
//   2. runs one warm-up scan (compiles the dev routes and workflow bundles), then four scenarios: steady, throttled,
//      outage, caps (tests/load/scenarios.ts);
//   3. writes docs/evidence/load-test.md (tests/load/report.ts) and exits non-zero if any check failed.
// Ports follow PORT_OFFSET like the e2e (app 3000 + offset, replay 3900 + offset, Postgres PG_PORT or 5432 + offset).
// LOAD_SCENARIOS=steady,caps runs a subset and writes the report to $TMPDIR instead of docs/evidence.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPLAY_PORT } from "../e2e/ports";
import { startReplayServer } from "../e2e/replay-server";
import { hasCoingeckoRecordings, RECORD_HINT, REPLAY_SET } from "../e2e/replay-set";
import { pollToTerminal, postScan, resetTables, startApp, stopApp, testDb, track } from "./fleet";
import { renderReport, summaryLines, type RunMeta } from "./report";
import { caps, LOAD_WALLETS, outage, REAL_LATENCY, steady, throttled, type Ctx, type ScenarioResult } from "./scenarios";

const ALL = { steady, throttled, outage, caps } as const;
type Name = keyof typeof ALL;
const REPORT = "docs/evidence/load-test.md";
const TMP = process.env.TMPDIR ?? tmpdir();

function selected(): Name[] {
  const raw = process.env.LOAD_SCENARIOS?.trim();
  if (!raw) return Object.keys(ALL) as Name[];
  const names = raw.split(",").map((s) => s.trim());
  const bad = names.filter((n) => !(n in ALL));
  if (bad.length) throw new Error(`LOAD_SCENARIOS: unknown ${bad.join(", ")}`);
  return names as Name[];
}

const git = (args: string[]): string => execFileSync("git", args, { encoding: "utf8" }).trim();

async function warmup(ctx: Ctx): Promise<string> {
  await resetTables(ctx.db);
  ctx.replay.setLoad({ latency: REAL_LATENCY, seed: 3 });
  const started = Date.now();
  const tracked = track([await postScan(0, LOAD_WALLETS[0], "192.0.2.1")]);
  await pollToTerminal(tracked, 10 * 60_000);
  const s = ctx.replay.summary();
  return `one scan of \`${LOAD_WALLETS[0].slice(0, 8)}…\` before the scenarios (ended \`${tracked[0]?.final ?? "not started"}\` in ${((Date.now() - started) / 1000).toFixed(1)} s, not counted; ${s.unrecorded.length} unrecorded requests; it fixed the replayed history: ${s.history.requests} gTFA requests, ${s.history.memoHits} answered from the map).`;
}

async function run(names: Name[]): Promise<{ results: ScenarioResult[]; meta: RunMeta }> {
  const replay = await startReplayServer({ port: REPLAY_PORT, cgDirs: [...REPLAY_SET, "key"], historyMemo: true, cgUnrecordedStatus: 404 });
  const appLog = join(TMP, "m4-07-app.log");
  const db = testDb();
  const startedAt = new Date().toISOString();
  console.log(`[load] replay server ${replay.url}; starting the app (log: ${appLog})`);
  const app = await startApp(appLog);
  const onSignal = (): void => {
    stopApp(app);
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    const ctx: Ctx = { db, replay, appLog };
    const warm = await warmup(ctx);
    console.log(`[load] warm-up: ${warm}`);
    const results: ScenarioResult[] = [];
    for (const name of names) {
      console.log(`[load] scenario ${name}…`);
      const r = await ALL[name](ctx);
      results.push(r);
      for (const c of r.checks) console.log(`[load]   ${c.pass ? "PASS" : "FAIL"} AC ${c.ac}: ${c.detail}`);
    }
    const meta: RunMeta = { sha: git(["rev-parse", "HEAD"]), dirty: git(["status", "--porcelain", "--", "src", "tests"]) !== "", startedAt, finishedAt: new Date().toISOString(), warmup: warm };
    return { results, meta };
  } finally {
    stopApp(app);
    await db.end();
    await replay.close();
  }
}

async function main(): Promise<void> {
  if (!hasCoingeckoRecordings()) {
    console.error(`test:load: ${RECORD_HINT}`);
    process.exit(1);
  }
  const names = selected();
  const { results, meta } = await run(names);
  const full = names.length === Object.keys(ALL).length;
  const out = full ? REPORT : join(TMP, "m4-07-load-test.md");
  writeFileSync(out, renderReport(results, meta));
  mkdirSync(".review/M4-07", { recursive: true });
  writeFileSync(".review/M4-07/load-run.json", `${JSON.stringify({ meta, results }, null, 1)}\n`);
  console.log(`[load] report: ${out}; raw: .review/M4-07/load-run.json`);
  for (const line of summaryLines(results)) console.log(line);
  const failed = results.flatMap((r) => r.checks).filter((c) => !c.pass);
  if (failed.length > 0) {
    console.error(`test:load: ${failed.length} check(s) failed`);
    process.exit(1);
  }
  process.exit(0);
}

await main();
