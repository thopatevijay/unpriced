// A per-run scratch database for each budget test file (M4-05): created with `createScratch` (never the shared
// database, never a fixed name), migrated, and reached through getDb() like the app. Runs only against a LOCAL
// Postgres (tests/helpers/local-db.ts); with VITEST_REQUIRE_DB=1 a missing one fails.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import * as schema from "@/db/schema";
import { createScratch, resolveLocalDb } from "../helpers/local-db";

export const { url: baseUrl, isLocal } = resolveLocalDb();

export interface BudgetDb {
  probe: Pool;
  close: () => Promise<void>;
}

/** Nothing is dropped on close (app pools may still hold connections); the next run prunes stale scratch databases. */
export async function freshDb(base: string): Promise<BudgetDb> {
  const { url, admin } = await createScratch(baseUrl, base);
  process.env.DATABASE_URL = url;
  const probe = new Pool({ connectionString: url, max: 2 });
  await migrate(drizzle({ client: probe, schema }), { migrationsFolder: "drizzle" });
  return {
    probe,
    close: async () => {
      await probe.end();
      await admin.end();
    },
  };
}
