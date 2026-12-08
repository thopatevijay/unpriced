// BL-01 7477073734: scratch databases are per run, and a run prunes only its own suite's leftovers older than
// SCRATCH_STALE_MS, never a database another worker is still using. Skips unless the Postgres is local.
import type { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createScratch, resolveLocalDb, SCRATCH_STALE_MS } from "../helpers/local-db";

const { url: baseUrl, isLocal } = resolveLocalDb();
const BASE = "unpriced_scratch_prune_test";

describe.skipIf(!isLocal)("scratch databases (BL-01 7477073734)", () => {
  const admins: Pool[] = [];
  const names = async (admin: Pool) =>
    (await admin.query<{ datname: string }>("SELECT datname FROM pg_database WHERE starts_with(datname, $1)", [`${BASE}_`])).rows
      .map((r) => r.datname);

  afterAll(async () => {
    const admin = admins[0];
    if (admin) for (const n of await names(admin)) await admin.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`);
    for (const a of admins) await a.end();
  });

  it("drops this suite's stale leftovers and keeps a database still in use", async () => {
    const now = Date.now();
    const stale = await createScratch(baseUrl, BASE, now - SCRATCH_STALE_MS - 60_000);
    const live = await createScratch(baseUrl, BASE, now - 60_000);
    const fresh = await createScratch(baseUrl, BASE, now);
    admins.push(stale.admin, live.admin, fresh.admin);
    const left = await names(fresh.admin);
    expect(left).not.toContain(stale.name);
    expect(left).toEqual(expect.arrayContaining([live.name, fresh.name]));
    expect(new URL(fresh.url).pathname).toBe(`/${fresh.name}`);
  });
});
