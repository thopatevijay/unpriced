import { neon } from "@neondatabase/serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzleNeonHttp } from "drizzle-orm/neon-http";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// Database adapter (ADR 0003): Drizzle over Neon's HTTP driver, one round trip per query, no pool to
// manage inside a serverless function. A localhost URL (docker Postgres from `make db-up`, the CI service,
// the integration tests) uses node-postgres instead, since the HTTP driver only speaks to Neon.
// Migrations do not use this client (drizzle-kit, TCP, unpooled).
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let cached: { url: string; db: Db } | undefined;

export function isLocalDatabaseUrl(url: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function getDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (cached?.url === url) return cached.db;
  const db: Db = isLocalDatabaseUrl(url)
    ? drizzleNodePg({ client: new Pool({ connectionString: url, max: 5 }), schema })
    : drizzleNeonHttp({ client: neon(url), schema });
  cached = { url, db };
  return db;
}
