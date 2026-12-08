// M4-07: the four load scenarios. Each starts cold (tables emptied, replay counters zeroed), runs 20 users against
// the app and the replay server, and returns what was measured plus its acceptance checks.
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import type { LoadKnobs, ReplayServer, ReplaySummary } from "../e2e/replay-server";
import { auditRetries } from "./retry-audit";
import { pollToTerminal, postScan, postUsers, resetTables, track, type Post, type Tracked } from "./fleet";

/**
 * The recorded wallets whose whole scan replays with no unrecorded request. Only the M4-06 hero, the pump.fun trader,
 * qualifies today: the other M0-03 wallets (2GvBC7up, 7LS3xt1T, 3TamJQZh, 3MT4Sd5t) were recorded by the M2-06 price
 * spike, and today's pipeline asks for requests those recordings lack (record-step `tokens/multi`, token pools,
 * OHLCV and trade windows), measured in the first M4-07 run: each answered 599, which trips the breaker and would
 * be measured as load. Add a wallet here once `pnpm fixtures:record` has filled its gaps.
 * Concurrent scans of one wallet share the market cache, so a later scan skips swaps an earlier one cached and asks
 * for a narrower wallet-trades window than the single cold scan that was recorded. Those requests are unrecorded:
 * the replay server answers them 404 (no retry, no breaker) and the report lists them.
 */
export const LOAD_WALLETS = ["3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj"] as const;

/**
 * Response latency, from measured live calls: CoinGecko median 577 ms / p95 1,420 ms over 1,458 successful calls
 * (docs/recon/coingecko-calls.jsonl, 2026-12-05..08); Helius signatures 253 ms and full pages 305 ms median, max
 * 671 ms (docs/evidence/helius-gtfa.md), modelled as median 280 ms / p95 500 ms.
 */
export const REAL_LATENCY: LoadKnobs["latency"] = {
  coingecko: { medianMs: 577, p95Ms: 1420 },
  solana: { medianMs: 280, p95Ms: 500 },
};

export const USERS = 20;
export const SCENARIO_TIMEOUT_MS = 20 * 60_000;
export const OUTAGE_MS = 60_000;
export const DAILY_CAP = 100;

export interface ScanRow {
  id: string;
  status: string;
  error_code: string | null;
  duration_ms: number | null;
  tx_count: number;
  steps: number;
  coingecko_calls: number;
  coingecko_cache_hits: number;
  helius_credits: number;
  needs_review: unknown;
}

export interface SloRow {
  eligible: string;
  within_target: string;
  failed: string;
  pct_within_3_min: string | null;
}

export interface Check {
  ac: string;
  pass: boolean;
  detail: string;
}

export interface ScenarioResult {
  name: string;
  description: string;
  posts: Post[];
  tracked: Tracked[];
  rows: ScanRow[];
  slo: SloRow;
  replay: ReplaySummary;
  checks: Check[];
  extra: Record<string, string>;
}

export interface Ctx {
  db: Pool;
  replay: ReplayServer;
  /** The app's log (pino JSON lines at info), read by the retry audit. */
  appLog: string;
}

/** The two SQL blocks of docs/evidence/slo.md (M4-08), run verbatim: the SLO, then the per-scan metrics. */
function sloSql(): { slo: string; perScan: string } {
  const blocks = [...readFileSync("docs/evidence/slo.md", "utf8").matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]!);
  if (blocks.length < 2) throw new Error("docs/evidence/slo.md: expected the SLO and per-scan SQL blocks");
  return { slo: blocks[0]!, perScan: blocks[1]! };
}

async function measure(ctx: Ctx): Promise<{ rows: ScanRow[]; slo: SloRow; replay: ReplaySummary }> {
  const sql = sloSql();
  const rows = (await ctx.db.query<ScanRow>(sql.perScan)).rows;
  const slo = (await ctx.db.query<SloRow>(sql.slo)).rows[0]!;
  return { rows, slo, replay: ctx.replay.summary() };
}

async function begin(ctx: Ctx, knobs: LoadKnobs): Promise<void> {
  await resetTables(ctx.db);
  ctx.replay.reset();
  ctx.replay.setLoad(knobs);
}

const users = (n: number, wallets: readonly string[], ipPrefix: string, from = 1) =>
  Array.from({ length: n }, (_, i) => ({ user: from + i, wallet: wallets[i % wallets.length]!, ip: `${ipPrefix}.${from + i}` }));

async function fleet(ctx: Ctx, knobs: LoadKnobs, onTick?: (t: Tracked[]) => void) {
  await begin(ctx, knobs);
  const posts = await postUsers(ctx.db, users(USERS, LOAD_WALLETS, "198.51.100"));
  const tracked = track(posts);
  await pollToTerminal(tracked, SCENARIO_TIMEOUT_MS, onTick);
  return { posts, tracked, ...(await measure(ctx)) };
}

const finishedOk = (t: Tracked[]): number => t.filter((x) => x.final === "complete" || x.final === "partial").length;

function commonChecks(r: Pick<ScenarioResult, "rows" | "replay" | "tracked">, name: string): Check[] {
  const steps = Math.max(0, ...r.rows.map((x) => x.steps));
  return [
    { ac: "5", pass: steps <= 10, detail: `${name}: max workflow steps per scan ${steps} (ceiling 10)` },
    { ac: "-", pass: r.replay.vendors.solana.unrecorded === 0, detail: `${name}: unrecorded Helius requests ${r.replay.vendors.solana.unrecorded} (every scan read the whole recorded history)` },
  ];
}

export async function steady(ctx: Ctx): Promise<ScenarioResult> {
  const r = await fleet(ctx, { latency: REAL_LATENCY, seed: 7 });
  const ok = finishedOk(r.tracked);
  const cg = r.replay.vendors.coingecko.peakPerMinute;
  const sol = r.replay.vendors.solana.peakPerSecond;
  const checks: Check[] = [
    { ac: "1", pass: r.posts.length === USERS && r.tracked.length === USERS && ok === USERS, detail: `steady: ${ok}/${USERS} complete or partial (${r.tracked.length} scans started)` },
    { ac: "1", pass: cg <= 450, detail: `steady: peak CoinGecko ${cg} requests in any 60 s (limit 450)` },
    { ac: "1", pass: sol <= 9, detail: `steady: peak Helius ${sol} requests in any 1 s (limit 9)` },
    ...commonChecks(r, "steady"),
  ];
  return { name: "steady", description: "20 concurrent scans, measured live latency", ...r, checks, extra: {} };
}

export async function throttled(ctx: Ctx): Promise<ScenarioResult> {
  const since = Date.now();
  const r = await fleet(ctx, { latency: REAL_LATENCY, throttle: { ratio: 0.1, retryAfterS: 2 }, seed: 11 });
  const ok = finishedOk(r.tracked);
  const l = r.replay.load;
  const a = auditRetries(ctx.appLog, since, Date.now(), 2000);
  const checks: Check[] = [
    { ac: "2", pass: l.throttled > 0 && a.throttled === l.throttled && a.followed > 0 && a.early === 0, detail: `throttled: ${l.throttled} answered 429 (Retry-After 2 s), ${a.throttled} seen by the scans; ${a.followed} retried by the same scan, ${a.early} before Retry-After (shortest wait ${a.minWaitMs ?? "-"} ms), ${a.unfollowed} not retried` },
    { ac: "2", pass: ok === USERS && r.tracked.length === USERS, detail: `throttled: ${ok}/${USERS} complete or partial` },
    ...commonChecks(r, "throttled"),
  ];
  const extra = {
    "replay server, by request key": `every 429 was followed by a request for its key after the Retry-After (${l.retriesHonoured} of ${l.throttled}, shortest ${l.minWaitMs ?? "-"} ms); ${l.retriesEarly} other requests for a throttled key arrived inside a window. All 20 scans replay one wallet, so those are other scans asking for the same key; the per-scan audit (transport log: same scan, same path, next attempt) is the check`,
  };
  return { name: "throttled", description: "as steady, and 10% of CoinGecko answers are 429 with Retry-After: 2", ...r, checks, extra };
}

export async function outage(ctx: Ctx): Promise<ScenarioResult> {
  const knobs: LoadKnobs = { latency: REAL_LATENCY, seed: 13 };
  let startedAt: number | null = null;
  let inFlight = 0;
  const r = await fleet(ctx, knobs, (t) => {
    if (startedAt !== null || !t.some((x) => x.seen.pricing !== undefined)) return;
    startedAt = Date.now();
    inFlight = t.filter((x) => x.final === null).length;
    ctx.replay.setLoad({ ...knobs, outage: { vendor: "coingecko", status: 503, durationMs: OUTAGE_MS } });
  });
  const parked = r.tracked.filter((x) => x.seen.waiting_for_data !== undefined);
  const resumed = parked.filter((x) => x.final === "complete" || x.final === "partial");
  const failed = r.tracked.filter((x) => x.final === "failed");
  const checks: Check[] = [
    { ac: "3", pass: startedAt !== null && parked.length > 0 && resumed.length === parked.length, detail: `outage: ${parked.length} scans entered waiting_for_data, ${resumed.length} of them resumed and finished` },
    { ac: "3", pass: failed.length === 0 && r.tracked.length === USERS && finishedOk(r.tracked) === USERS, detail: `outage: ${finishedOk(r.tracked)}/${USERS} complete or partial, ${failed.length} failed` },
    ...commonChecks(r, "outage"),
  ];
  const extra = {
    "outage window": `${r.replay.load.outageFrom ?? "-"} → ${r.replay.load.outageUntil ?? "-"} (CoinGecko 503 for ${OUTAGE_MS / 1000} s, started when the first scan reached pricing)`,
    "scans in flight at outage start": String(inFlight),
    "CoinGecko requests answered 503": String(r.replay.load.outageAnswered),
  };
  return { name: "outage", description: "as steady, and CoinGecko answers 503 for 60 s mid-run", ...r, checks, extra };
}

/** The daily cap with 2 of 100 scans left and 20 users, then the per-IP limit (5 an hour) from one IP. */
export async function caps(ctx: Ctx): Promise<ScenarioResult> {
  await begin(ctx, { latency: REAL_LATENCY, seed: 17 });
  const day = new Date().toISOString().slice(0, 10);
  // Harness: 98 of today's 100 scans used, so 2 are left.
  await ctx.db.query("INSERT INTO rate_buckets (key, tokens) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET tokens = $2", [`scans:day:${day}`, String(DAILY_CAP - 2)]);
  const before = Number((await ctx.db.query<{ n: string }>("SELECT count(*) AS n FROM scans")).rows[0]!.n);
  const capPosts = await postUsers(ctx.db, users(USERS, LOAD_WALLETS, "198.51.100", 201));
  const after = Number((await ctx.db.query<{ n: string }>("SELECT count(*) AS n FROM scans")).rows[0]!.n);
  // Same IP, 6 posts: the per-IP check runs first, so the 6th is refused whatever the first five got.
  const ipPosts: Post[] = [];
  for (let i = 1; i <= 6; i++) ipPosts.push(await postScan(100 + i, LOAD_WALLETS[0], "203.0.113.7"));
  const used = (await ctx.db.query<{ tokens: string }>("SELECT tokens FROM rate_buckets WHERE key = $1", [`scans:day:${day}`])).rows[0]?.tokens;
  const tracked = track([...ipPosts, ...capPosts]);
  await pollToTerminal(tracked, SCENARIO_TIMEOUT_MS);
  const m = await measure(ctx);
  const ip6 = ipPosts[5]!;
  const accepted = capPosts.filter((p) => p.status === 202).length;
  const capped = capPosts.filter((p) => p.status === 503 && p.code === "daily_cap" && p.retryAfter);
  const checks: Check[] = [
    { ac: "4", pass: ipPosts.slice(0, 5).every((p) => p.status !== 429) && ip6.status === 429 && ip6.code === "rate_limited", detail: `caps: one IP, 6 posts → ${ipPosts.map((p) => p.status).join(", ")} (6th: ${ip6.code ?? "-"}, retry-after ${ip6.retryAfter ?? "-"} s)` },
    { ac: "4", pass: accepted === 2 && capped.length === USERS - 2, detail: `caps: 2 scans left today, ${USERS} users → ${accepted} × 202, ${capped.length} × 503 daily_cap with retry-after` },
    { ac: "4", pass: after - before === 2 && Number(used) === DAILY_CAP, detail: `caps: scans created by the ${USERS} users ${after - before}; day bucket ${used}/${DAILY_CAP}; no scan row (so no workflow) for a capped request` },
    ...commonChecks({ ...m, tracked }, "caps"),
  ];
  const extra = { "per-IP posts": ipPosts.map((p) => `${p.status}${p.code ? ` ${p.code}` : ""}`).join(", ") };
  return { name: "caps", description: "daily cap with 2 of 100 left and 20 users; then the per-IP limit (5/h) from one IP", posts: [...ipPosts, ...capPosts], tracked, ...m, checks, extra };
}
