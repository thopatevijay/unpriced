// Which Postgres the DB-backed integration tests use. They run only against a LOCAL database
// (TEST_DATABASE_URL, else DATABASE_URL_UNPOOLED) and skip otherwise, so a shell pointing at Neon never
// gets its database dropped. A skip must not pass a gate silently (BL-01 7443241315): with
// VITEST_REQUIRE_DB=1 a missing or non-local URL throws at import instead, failing the test file.

import { randomBytes } from "node:crypto";
import { Pool } from "pg";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

export function isLocalPostgres(url: string): boolean {
  try {
    return LOCAL_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export interface LocalDb {
  /** The configured URL (may be empty or remote when `isLocal` is false). */
  url: string;
  isLocal: boolean;
}

export function resolveLocalDb(env: Readonly<Record<string, string | undefined>> = process.env): LocalDb {
  const url = env.TEST_DATABASE_URL ?? env.DATABASE_URL_UNPOOLED ?? "";
  const isLocal = isLocalPostgres(url);
  if (!isLocal && env.VITEST_REQUIRE_DB === "1") {
    throw new Error(
      "VITEST_REQUIRE_DB=1 but TEST_DATABASE_URL / DATABASE_URL_UNPOOLED is not a local Postgres: " +
        "the DB-backed integration tests would skip. Run `make db-up` and export TEST_DATABASE_URL.",
    );
  }
  return { url, isLocal };
}

/** A scratch database older than this belongs to a run that has ended; the next run of the same suite drops it. */
export const SCRATCH_STALE_MS = 60 * 60 * 1000;

/**
 * A per-run database name, `<base>_<unix seconds, base 36>_<6 hex>`. Parallel worktree workers share one Postgres on
 * :5432, so a fixed name let one suite drop another's database mid-run (BL-01 7477073734). The time part lets a
 * later run prune leftovers without touching a database that is still in use.
 */
export function scratchName(base: string, now = Date.now()): string {
  const name = `${base}_${Math.floor(now / 1000).toString(36)}_${randomBytes(3).toString("hex")}`;
  if (!/^[a-z0-9_]{1,63}$/.test(name)) throw new Error(`bad scratch database name: ${name}`);
  return name;
}

/** When `name` is a scratch database of `base`, the time it was created (ms); otherwise undefined. */
export function scratchCreatedAt(name: string, base: string): number | undefined {
  if (!name.startsWith(`${base}_`)) return undefined;
  const m = /^([0-9a-z]+)_[0-9a-f]{6}$/.exec(name.slice(base.length + 1));
  return m ? parseInt(m[1]!, 36) * 1000 : undefined;
}

/**
 * Creates an empty scratch database (the caller migrates it) and drops this suite's scratch databases older than
 * SCRATCH_STALE_MS. Nothing is dropped in `afterAll`: app pools may still hold connections, and a forced drop
 * surfaces as unhandled "terminating connection" errors. Tests never migrate the shared database either: two
 * files migrating one brand-new database at once raced on `CREATE TABLE app_meta` (BL-01 7477073734).
 */
export async function createScratch(baseUrl: string, base: string, now = Date.now()): Promise<{ name: string; url: string; admin: Pool }> {
  const name = scratchName(base, now);
  const admin = new Pool({ connectionString: baseUrl, max: 1 });
  const { rows } = await admin.query<{ datname: string }>("SELECT datname FROM pg_database WHERE starts_with(datname, $1)", [`${base}_`]);
  for (const { datname } of rows) {
    const at = scratchCreatedAt(datname, base);
    if (at === undefined || now - at < SCRATCH_STALE_MS) continue;
    // Another run may be pruning the same leftover; losing that race is fine.
    await admin.query(`DROP DATABASE IF EXISTS ${datname} WITH (FORCE)`).catch(() => undefined);
  }
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  return { name, url: url.toString(), admin };
}
