// M4-07: the load test's moving parts. Starts the e2e app (tests/e2e/start-app.ts) as its own process group, posts
// scans the way many users would (one IP per user), and polls each scan to a terminal status, recording every
// status it was seen in. Talks to the app over HTTP only; the test database is touched for two harness-only edits
// (rename a created scan's dedupe key so a recorded wallet can be scanned again; reset tables between scenarios).
import { spawn, type ChildProcess } from "node:child_process";
import { openSync } from "node:fs";
import { Pool } from "pg";
import { APP_PORT, BASE_URL, REPLAY_PORT, e2eDbUrl } from "../e2e/ports";

export const TERMINAL = new Set(["complete", "partial", "failed"]);

export interface Post {
  user: number;
  wallet: string;
  ip: string;
  status: number;
  id: string | null;
  code: string | null;
  retryAfter: string | null;
  at: number;
}

export interface Tracked {
  id: string;
  wallet: string;
  postedAt: number;
  /** First time each status was seen by the poller (ms since epoch). */
  seen: Record<string, number>;
  final: string | null;
  endedAt: number | null;
}

export async function startApp(logFile: string): Promise<ChildProcess> {
  const out = openSync(logFile, "w");
  const child = spawn("pnpm", ["exec", "tsx", "tests/e2e/start-app.ts"], {
    detached: true,
    stdio: ["ignore", out, out],
    env: { ...process.env, E2E_PORT: String(APP_PORT), E2E_REPLAY_PORT: String(REPLAY_PORT), E2E_LOG_LEVEL: "info" },
  });
  for (const until = Date.now() + 240_000; Date.now() < until; ) {
    if (child.exitCode !== null) throw new Error(`app exited (${child.exitCode}); see ${logFile}`);
    const ok = await fetch(`${BASE_URL}/api/health`).then((r) => r.ok, () => false);
    if (ok) return child;
    await sleep(1000);
  }
  stopApp(child);
  throw new Error(`app did not answer /api/health in 240 s; see ${logFile}`);
}

export function stopApp(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function testDb(): Pool {
  return new Pool({ connectionString: e2eDbUrl(), max: 2 });
}

/** Empties every app table (scans, ledger, caches, rate buckets) so each scenario starts cold. */
export async function resetTables(db: Pool): Promise<void> {
  const { rows } = await db.query<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'");
  if (rows.length === 0) return;
  await db.query(`TRUNCATE ${rows.map((r) => `"${r.t}"`).join(", ")} RESTART IDENTITY CASCADE`);
}

/** One user's POST /api/scans, from its own IP (`x-forwarded-for`, as Vercel reports it). */
export async function postScan(user: number, wallet: string, ip: string): Promise<Post> {
  const at = Date.now();
  const res = await fetch(`${BASE_URL}/api/scans`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ wallet }),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; code?: string };
  return { user, wallet, ip, status: res.status, id: body.id ?? null, code: body.code ?? null, retryAfter: res.headers.get("retry-after"), at };
}

/**
 * Harness only: the dedupe key is sha256(wallet, "", UTC day), so a recorded wallet starts one scan a day. Renaming
 * the created scan's key lets the next user scan the same recorded wallet as a new scan (distinct dedupe input).
 */
export async function freeDedupeKey(db: Pool, id: string, user: number): Promise<void> {
  await db.query("UPDATE scans SET dedupe_key = dedupe_key || $2 WHERE id = $1", [id, `:m4-07-user-${user}`]);
}

/**
 * Posts one scan per user. Users of the same wallet go one after another (each 202 frees the key first); different
 * wallets go in parallel, so all users post within a few seconds.
 */
export async function postUsers(db: Pool, users: Array<{ user: number; wallet: string; ip: string }>): Promise<Post[]> {
  const chains = new Map<string, typeof users>();
  for (const u of users) chains.set(u.wallet, [...(chains.get(u.wallet) ?? []), u]);
  const posts: Post[] = [];
  await Promise.all(
    [...chains.values()].map(async (chain) => {
      for (const u of chain) {
        const p = await postScan(u.user, u.wallet, u.ip);
        if (p.status === 202 && p.id) await freeDedupeKey(db, p.id, u.user);
        posts.push(p);
      }
    }),
  );
  return posts.sort((a, b) => a.user - b.user);
}

async function scanStatus(id: string): Promise<string | null> {
  const res = await fetch(`${BASE_URL}/api/scans/${id}`).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json()) as { status: string }).status;
}

/** Polls every tracked scan once a second until all are terminal; `onTick` sees the state after each round. */
export async function pollToTerminal(tracked: Tracked[], timeoutMs: number, onTick?: (t: Tracked[]) => void): Promise<void> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; ) {
    await Promise.all(
      tracked.filter((t) => t.final === null).map(async (t) => {
        const status = await scanStatus(t.id);
        if (status === null) return;
        const now = Date.now();
        t.seen[status] ??= now;
        if (TERMINAL.has(status)) {
          t.final = status;
          t.endedAt = now;
        }
      }),
    );
    onTick?.(tracked);
    if (tracked.every((t) => t.final !== null)) return;
    await sleep(1000);
  }
}

export function track(posts: Post[]): Tracked[] {
  return posts.filter((p) => p.status === 202 && p.id).map((p) => ({ id: p.id!, wallet: p.wallet, postedAt: p.at, seen: {}, final: null, endedAt: null }));
}
